import {readFileSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fail} from '../../common.mjs'

export function coverFile(path) {
  const st=statSync(path)
  if(!st.isFile() || !st.size || st.size>32*1024*1024) throw fail('INVALID_ARGUMENT','Use a cover image up to 32 MiB')
  const input=readFileSync(path)
  const png=input.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
  if(!(png ? /\.png$/i.test(path) : /\.jpe?g$/i.test(path) && input[0]===255 && input[1]===216))
    throw fail('INVALID_ARGUMENT','Expected a PNG or JPEG matching its extension')
  function decode(program,args) {
    const r=spawnSync(program,['-v','error','-f','image2pipe','-c:v',png?'png':'mjpeg','-i','pipe:0',...args],
      {input,timeout:15000,maxBuffer:1024*1024})
    if(r.error || r.status!==0 || !r.stdout.length)throw fail('COVER_DECODE','Check ffmpeg, ffprobe and the local image')
    return r.stdout
  }
  const {width,height,sample_aspect_ratio:sar}=JSON.parse(decode('ffprobe',['-show_streams','-of','json'])).streams[0]
  if(!width || width*4!==height*3 || ![undefined,'N/A','1:1'].includes(sar))
    throw fail('INVALID_ARGUMENT','Expected an upright 3:4 cover')
  const rgb=decode('ffmpeg',['-frames:v','1','-vf','scale=36:48:flags=area','-pix_fmt','rgb24','-f','rawvideo','-'])
  if(rgb.length!==36*48*3)throw fail('COVER_DECODE','Unreadable thumbnail')
  return {width,height,digest:createHash('sha256').update(input).digest('hex'),rgb}
}

// Compare spatial samples as well as the average so that changed crops fail closed.
export function compareCover(target,preview) {
  const {width,height,pixels}=preview||{}
  const result={targetDigest:target.digest,width,height,matched:false}
  if(!width || width*4!==height*3 || pixels?.length!==target.rgb.length)return result
  const bytes=Buffer.from(pixels)
  let sum=0,large=0
  for(let i=0;i<bytes.length;i++){
    const delta=Math.abs(target.rgb[i]-bytes[i])
    sum+=delta
    if(delta>30)large++
  }
  const mae=sum/bytes.length
  return {...result,previewDigest:createHash('sha256').update(bytes).digest('hex'),
    meanError:+mae.toFixed(3),matched:mae<7 && large/bytes.length<0.035}
}

// Serialized into the bound seller frame. Never address the publish button.
export async function coverPage({step}) {
  const visible=x=>x.getClientRects().length && getComputedStyle(x).visibility!=='hidden'
  const unique=a=>a.length===1?a[0]:null
  const selected=unique([...document.querySelectorAll('img.cover3to4-originImg')].filter(visible))
  if(!selected)return {error:'Missing unique selected cover'}
  const scope=selected.closest('[class*="cover3to4-"]:not(img)') || selected.parentElement
  const dialogs=[...document.querySelectorAll('[role="dialog"],.next-dialog,.ant-modal,.el-dialog')].filter(visible)
  const modal=unique(dialogs.filter(x=>/封面|裁剪|本地上传/.test(x.innerText)&&!x.contains(selected)&&!x.querySelector('[data-cangjie-editable]')))
  async function sample(img) {
    if(!img?.complete || !img.naturalWidth)return null
    const url=img.currentSrc||img.src
    try {
      let source=img
      if(new URL(url,location.href).origin!==location.origin && !url.startsWith('data:')){
        source=new Image()
        source.crossOrigin='anonymous'
        source.src=url
        await Promise.race([source.decode(),new Promise((_,reject)=>setTimeout(reject,4500))])
      }
      const canvas=document.createElement('canvas')
      canvas.width=36;canvas.height=48
      const ctx=canvas.getContext('2d')
      ctx.imageSmoothingQuality='high'
      ctx.drawImage(source,0,0,36,48)
      const pixels=Array.from(ctx.getImageData(0,0,36,48).data).filter((_,i)=>i%4!==3)
      if(!img.isConnected || url!==(img.currentSrc||img.src))return null
      return {width:img.naturalWidth,height:img.naturalHeight,pixels}
    }catch{return null}
  }
  if(step==='sample')return {preview:await sample(selected),dialog:!!modal}
  const input=()=>unique([...(modal||scope).querySelectorAll('input[type=file]')].filter(x=>
    !x.disabled && !x.multiple && !x.files.length && /image\/|\.png|\.jpg|\.jpeg/i.test(x.accept) && !/video|mp4/i.test(x.accept)))
  if(step==='edit'){
    if(input()||modal)return {ready:true}
    const edit=unique([...scope.querySelectorAll('button,span,div,a')].filter(x=>
      visible(x)&&!x.disabled&&x.innerText.trim()==='编辑'&&!x.children.length))
    if(!edit)return {error:'Open the custom cover editor in this task'}
    edit.click()
    return {opened:true}
  }
  if(step==='ready')return {ready:!!input()}
  if(step==='cover-file')return input()
  if(step==='dialog-preview' && modal){
    const img=unique([...modal.querySelectorAll('img')].filter(x=>visible(x)&&x.naturalWidth>0&&x.naturalWidth*4===x.naturalHeight*3))
    return {preview:await sample(img)}
  }
  if(step==='apply' && modal){
    const button=unique([...modal.querySelectorAll('button')].filter(x=>visible(x)&&!x.disabled&&/^(确定|确认|完成|应用)$/.test(x.innerText.trim())))
    if(!button)return {error:'Check the cover editor controls'}
    button.click()
    return {applied:true}
  }
  return {}
}
