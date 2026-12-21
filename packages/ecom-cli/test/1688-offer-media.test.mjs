import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {parse} from '../lib/cli.mjs';
import {
  collectOfferMedia, normalizeOfferMedia, offerMediaOptions,
} from '../lib/data/alibaba/offer-media.mjs';

const itemId = '123456789012';
const detailUrl = 'https://detail.1688.com/offer/' + itemId + '.html';
const cdn = 'https://cbu01.alicdn.com/img/ibank/';
const photo = cdn + 'image.jpg';
const video = 'https://cloud.video.taobao.com/play/test.mp4?signature=sample';

test('1688 accepts one exact offer identity and a new JSON path', () => {
  assert.equal(offerMediaOptions(parse(['1688','media',itemId]).options).url.href, detailUrl);
  assert.equal(offerMediaOptions(parse(['1688','media',detailUrl + '?hotSaleSkuId=7#details']).options).url.href,
    detailUrl + '?hotSaleSkuId=7');
  assert.throws(() => parse(['1688','media',itemId,'--url',detailUrl]), {code:'INVALID_ARGUMENT'});
  assert.throws(() => parse(['1688','media','https://detail.1688.com.example.com/offer/123.html']), {code:'INVALID_ARGUMENT'});
  assert.throws(() => parse(['1688','media',itemId,'--output','assets']), {code:'INVALID_ARGUMENT'});
});

test('1688 preserves ordered links, maps exact SKU options and keeps display price separate', () => {
  const attributes = [{name:'材质',value:'PP',values:['PP']}];
  const packaging = {pieceWeightScale:{pieceWeightScaleInfo:[{skuId:7,length:30,weight:760}]}};
  const report = normalizeOfferMedia({
    mainImages:[photo], galleryImages:[photo,cdn + 'other.jpg'],
    galleryVideos:[{videoId:4},{videoId:4,videoUrl:video,coverUrl:photo}],
    skuOptions:[{propertyId:'1',property:'规格',values:[{name:'中号',imageUrl:photo},{name:'小号'}]},
      {propertyId:'2',property:'形状',values:[{name:'方形'}]}],
    skuInfo:[{skuId:7,optionNames:['中号','方形'],price:'13.00'},{skuId:8,optionNames:['小号','方形'],price:'10.60'}],
    prices:{priceModel:{specificSkuPriceModel:{price:'13.00',specificSkuId:'7'}}},
    attributes, packaging, officialDocuments:[{name:'许可证',value:'样例编号'}],
    description:[{kind:'image',url:cdn + 'first.jpg'},{kind:'image',url:cdn + 'second.jpg'}],
  }, {data:{certificates:[],simpleCertificateInfo:{productLicenseIcons:[]}}});
  assert.deepEqual(report.mainVideos,[{url:video,videoId:'4',posterUrl:photo}]);
  assert.equal(report.price.displayPrice,'13.00');
  assert.deepEqual(report.skus.map(({skuId,name,price,imageUrls}) => ({skuId,name,price,imageUrls})), [
    {skuId:'7',name:'中号 / 方形',price:'13.00',imageUrls:[photo]},
    {skuId:'8',name:'小号 / 方形',price:'10.60',imageUrls:[]},
  ]);
  assert.deepEqual(report.attributes,attributes);
  assert.deepEqual(report.packaging,packaging);
  assert.deepEqual(report.coverage.certificates,{status:'captured',count:1});
  assert.deepEqual(report.descriptionImages,[cdn + 'first.jpg',cdn + 'second.jpg']);
});

test('1688 distinguishes absent modules from rejected or unavailable sources', () => {
  const report = normalizeOfferMedia({
    mainImages:[photo], galleryImages:[photo], galleryVideos:[{videoId:9}],
    skuAbsent:true, description:[{kind:'image',url:'https://not-a-platform.test/offer.jpg'}],
    officialDocuments:[{name:'许可证',value:'样例编号'}],
  }, {error:'1688_CERTIFICATES_REQUEST_FAILED'});
  assert.equal(report.coverage.mainVideos.status,'unavailable');
  assert.equal(report.mainVideos[0].videoId,'9');
  assert.equal(report.coverage.skus.status,'absent');
  assert.equal(report.coverage.packaging.status,'absent');
  assert.equal(report.coverage.certificates.status,'partial');
  assert.equal(report.coverage.description.status,'unavailable');
});

test('1688 reads the selected Ecom container through its native mailbox and writes the existing report schema', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ecom-offer-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const out=path.join(dir,'offer.json');
  const container={id:'shop-id',name:'1688 sample',platform:'custom',homeUrl:'https://www.1688.com/'};
  const connection={channel:'stable',endpoint:{instanceId:'browser-id',pid:42,nativeReadProtocol:1,managedPageReadProtocol:1,alibaba1688OfferProtocol:1}};
  const deps={
    discover:()=>connection,
    call:async (target, request)=>{
      assert.equal(target,connection);
      if(request.method==='shops.list')return {shops:[{id:'taobao',name:'Other',platform:'taobao'},container]};
      assert.deepEqual(request,{method:'1688.offer.get',containerId:container.id,url:detailUrl});
      return {containerId:container.id,itemId,operationId:'read-id',visibleTabsCreated:false,closeRequested:false,taskId:'t',taskState:'completed',
        offer:{mainImages:[photo],galleryImages:[photo],videoAbsent:true,skuAbsent:true,attributes:[],description:[]},
        certificate:{data:{offerId:itemId,certificates:[{name:'sample'}]}}};
    },
  };
  const receipt=await collectOfferMedia({'item-id':itemId,out},deps);
  const report=JSON.parse(fs.readFileSync(out,'utf8'));
  assert.equal(receipt.operationId,'read-id');
  assert.equal(receipt.instance.channel,'stable');
  assert.equal(report.transport,'native-ecom-background-page');
  assert.deepEqual(report.certificates.response.certificates,[{name:'sample'}]);
  await assert.rejects(collectOfferMedia({'item-id':itemId,out},deps),{code:'OUTPUT_EXISTS'});
  const another=path.join(dir,'another.json');
  await assert.rejects(collectOfferMedia({'item-id':itemId,out:another,container:'Other'},deps),{code:'1688_CONTAINER_REQUIRED'});
  await assert.rejects(collectOfferMedia({'item-id':itemId,out:another},{
    discover:()=>({endpoint:{}}),
  }),{code:'BROWSER_UPGRADE_REQUIRED'});
  assert.ok(!fs.existsSync(another));
});
