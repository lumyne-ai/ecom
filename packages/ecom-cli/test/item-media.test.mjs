import assert from 'node:assert/strict';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {parse} from '../lib/cli.mjs';
import {readFileSync} from 'node:fs';
import {improvesCoverage, isProductUrl, normalizeItemMedia, readDescription, shouldSearch} from '../lib/data/taobao/item-media.mjs';

const itemId = '100000000001';
const image = n => 'https://img.alicdn.com/' + n + '.jpg';

// Test the browser's actual extractor rather than a CLI copy.
const native=readFileSync(new URL('../../../browser/ecom/product_read.h',import.meta.url),'utf8');
const pageState=native.match(/function pageState\(itemId\) \{[\s\S]*?\n\}/)[0];

test('item media searches incomplete short-link results and only accepts exact product URLs', () => {
  const first = {detail:{title:'Sample product', shop:{shopName:'Sample store'}}, coverage:{mainImages:{status:'captured', count:3}}};
  const full = {...first, coverage:{mainImages:{status:'captured', count:5}}};
  assert.equal(shouldSearch(first), true);
  assert.equal(shouldSearch(full), false);
  assert.equal(shouldSearch(first, 'explicit'), false);
  assert.equal(shouldSearch({...first, detail:{title:'Sample product'}}), true);
  assert.equal(shouldSearch({...first, detail:{shop:{shopName:'Sample store'}}}), false);
  assert.equal(shouldSearch({...first, error:{code:'TAOBAO_ACCESS_RESTRICTED'}}), false);
  assert.equal(improvesCoverage(first, full), true);
  assert.equal(improvesCoverage(full, first), false);
  const url = 'https://detail.tmall.com/item.htm?id=' + itemId;
  assert.equal(isProductUrl(url + '&spm=sample', itemId), true);
  assert.equal(isProductUrl(url + '&id=other', itemId), false);
  assert.equal(isProductUrl(url, '2'), false);
  assert.equal(isProductUrl(url.replace('detail.tmall.com', 'other.example'), itemId), false);
});

test('item media keeps image and video order and maps SKU images to their options', () => {
  const state = {
    item:{itemId, images:[image(3), image(1), image(2)]},
    props:[{pid:1, values:[{vid:4, image:image(4)}, {vid:5, image:image(5)}]}],
    skus:[{skuId:10, propPath:'1:5'}],
    videos:[{url:'http://cloud.video.taobao.com/play/a.mp4?quality=hd', videoThumbnailURL:image(6)},
      {coverUrl:image(7)}, {videoUrl:'https://video.alicdn.com/b.mp4'}],
  };
  const report = normalizeItemMedia(state, itemId);
  assert.deepEqual(report.detail.mainImages, [image(3), image(1), image(2)]);
  assert.deepEqual(report.detail.properties[0].values.map(x=>x.imageUrl), [image(4), image(5)]);
  assert.deepEqual(report.detail.skus[0].imageUrls, [image(5)]);
  assert.equal(report.mainVideos.status, 'partial');
  assert.deepEqual(report.mainVideos.records.map(x=>x.sourceIndex), [0,2]);
  assert.equal(report.mainVideos.records[0].url, 'https://cloud.video.taobao.com/play/a.mp4?quality=hd');
  assert.equal(report.mainVideos.records[0].posterUrl, image(6));
  assert.equal(normalizeItemMedia({...state, videos:[]}, itemId).mainVideos.status, 'absent');
  assert.equal(normalizeItemMedia({...state, videos:null}, itemId).mainVideos.status, 'unavailable');
  assert.throws(() => normalizeItemMedia(state, '2'), {code:'ITEM_ID_MISMATCH'});
});

test('item media reads observed prices from serialized page state by SKU ID', () => {
  const sku = skuId => ({skuId, propPath:'1:5'});
  const quoted = {priceText:'9.89', priceTitle:'店铺优惠后'};
  const paid = {priceText:'8.80', priceTitle:'到手价'};
  const res = {
    item:{itemId},
    skuBase:{props:[{pid:1, name:'颜色', values:[{vid:5, name:'白色', image:image(5)}]}],
      skus:[sku(12), sku('11'), sku(13), sku(14), sku(15), sku(16), sku(17), sku(18)]},
    skuCore:{sku2info:{
      0:{price:quoted, subPrice:paid},
      11:{price:quoted, subPrice:paid},
      12:{price:paid, subPrice:quoted},
      13:{price:quoted},
      14:{price:paid, subPrice:{...paid, priceText:''}},
      15:{price:{priceText:'12.00'}},
      16:{price:{...quoted, priceText:'0.00'}, subPrice:{...paid, priceText:' '}},
      17:null,
    }},
  };
  const evaluate = () => JSON.parse(JSON.stringify(runInNewContext(
    '(' + pageState.toString() + ')(' + JSON.stringify(itemId) + ')', {
      document:{body:{innerText:''}},
      location:new URL('https://item.taobao.com/item.htm?id=' + itemId), URL,
      window:{__ICE_APP_CONTEXT__:{loaderData:{home:{data:{res}}}}},
    },
  )));
  const mediaFields = {
    propPath:'1:5', options:[{pid:'1', vid:'5', property:'颜色', name:'白色', imageUrl:image(5)}],
    imageUrls:[image(5)],
  };
  const displayed = {price:'9.89', priceLabel:'店铺优惠后'};
  assert.deepEqual(normalizeItemMedia(evaluate(), itemId).detail.skus, [
    {skuId:'12', ...mediaFields, ...displayed, paidPrice:'8.80'},
    {skuId:'11', ...mediaFields, ...displayed, paidPrice:'8.80'},
    {skuId:'13', ...mediaFields, ...displayed},
    {skuId:'14', ...mediaFields, paidPrice:'8.80'},
    {skuId:'15', ...mediaFields, price:'12.00', priceLabel:null},
    {skuId:'16', ...mediaFields},
    {skuId:'17', ...mediaFields},
    {skuId:'18', ...mediaFields},
  ]);
  delete res.skuCore;
  assert.deepEqual(normalizeItemMedia(evaluate(), itemId).detail.skus,
    res.skuBase.skus.map(({skuId}) => ({skuId:String(skuId), ...mediaFields})));
});

test('description collection follows layout and stops on platform restrictions', () => {
  const payload = {ret:['SUCCESS::OK'], data:{components:{
    layout:[{ID:'second',key:'desc_single_image'}, {ID:'first',key:'desc_richtext'}, {ID:'detail_pic_tmallPriceDesc_1',key:'desc_single_image'}],
    componentData:{
      first:{model:{itemId,text:'<img src="' + image(1) + '"><img data-src="' + image(3) + '">'}},
      second:{model:{itemId,picUrl:image(2)}},
    },
  }}};
  assert.deepEqual(readDescription('callback(' + JSON.stringify(payload) + ')', itemId).images,
    [image(2),image(1),image(3)]);
  assert.throws(() => readDescription(JSON.stringify(payload), '2'), {code:'ITEM_ID_MISMATCH'});
  assert.throws(() => readDescription('{"ret":["FAIL_SYS_USER_VALIDATE"]}', itemId), {code:'TAOBAO_ACCESS_RESTRICTED'});
});

test('item media requires an exact container selector, digits and a JSON output path', () => {
  const argv = ['item','media','--container','Buyer','--item-id',itemId,'--out','media.json'];
  assert.equal(parse(argv).command,'item media');
  assert.throws(() => parse(argv.slice(0,-2)), {code:'INVALID_ARGUMENT'});
});
