import * as T from 'three'
import {SVGLoader} from 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/SVGLoader.js'
import {OrbitControls} from 'https://esm.sh/three@0.170.0/examples/jsm/controls/OrbitControls.js?external=three'
import init from 'https://cdn.jsdelivr.net/npm/manifold-3d@3.0.1/manifold.js'
import {zipSync,strToU8} from 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js'
const $=id=>document.getElementById(id)
$('help').onclick=()=>{
 $('guide').hidden=!$('guide').hidden
 $('help').setAttribute('aria-expanded',String(!$('guide').hidden))
}
const pickers=[$('cardColor'),$('textColor'),$('symbolColor')]
function palette(){
 return '<basematerials id="1">'+pickers.map(input=>'<base name="'+input.value+'" displaycolor="'+input.value.toUpperCase()+'"/>').join('')+'</basematerials>'
}
const m=await init({locateFile:f=>'https://cdn.jsdelivr.net/npm/manifold-3d@3.0.1/'+f})
m.setup()
await ready()
const [basePaths,symbol]=await fetch('template.json').then(r=>r.json())
const scene=new T.Scene(),cam=new T.PerspectiveCamera(35,1,.1,3000),render=new T.WebGLRenderer({alpha:true,antialias:true})
const view=$('view')
view.append(render.domElement)
cam.position.set(24,0,285)
const orbit=new OrbitControls(cam,render.domElement)
function draw(){render.render(scene,cam)}
orbit.addEventListener('change',draw)
new ResizeObserver(()=>{
 cam.aspect=view.clientWidth/view.clientHeight
 cam.updateProjectionMatrix()
 render.setSize(view.clientWidth,view.clientHeight)
 draw()
}).observe(view)
scene.add(new T.HemisphereLight(0xffffff,0xdce6ff,1.6))
const sun=new T.DirectionalLight(0xffffff,1.7)
sun.position.set(2,3,6)
scene.add(sun)
let img,timer,xml,revision=0
function update(){
 $('save').disabled=true
 clearTimeout(timer)
 timer=setTimeout(build,180)
}
async function load(v){
 const id=++revision
 img=null
 $('art').value='Custom'
 update()
 try{
 if(typeof v==='string'){
 v=v.trim()
 if(v.startsWith('<'))v=new Blob([v],{type:'image/svg+xml'})
 else if(/^https?:\/\//i.test(v))v=await fetch(v).then(r=>r.blob())
 else throw Error()
 }
 const image=new Image()
 image.src=URL.createObjectURL(v)
 try{await image.decode()}finally{URL.revokeObjectURL(image.src)}
 if(id===revision){img=image;update()}
 }catch{$('status').textContent='Try a local image file'}
}
document.oninput=e=>{
 if(pickers.includes(e.target)){
  for(const mesh of scene.children){
   if(mesh.isMesh)mesh.material.color.set(pickers[mesh.userData.part].value)
  }
  draw()
  return
 }
 if(e.target.id==='file')return
 if(e.target.id==='source')load(e.target.value)
 else update()
}
$('file').onchange=e=>load(e.target.files[0])
document.ondragover=e=>e.preventDefault()
document.ondrop=e=>{
 e.preventDefault()
 load(e.dataTransfer.files[0]||e.dataTransfer.getData('text/plain'))
}
document.onpaste=e=>{
 if(e.clipboardData.files.length){
 e.preventDefault()
 load(e.clipboardData.files[0])
 }
}
// Merge identical horizontal runs across adjacent scanlines.
function trace(c,cut,invert=false){
 const w=c.width,h=c.height,data=c.getContext('2d').getImageData(0,0,w,h).data
 const paths=[]
 let previous=new Map()
 for(let y=0;y<h;y++){
 const current=new Map()
 let start=-1
 for(let x=0;x<=w;x++){
 const i=(y*w+x)*4
 const active=x<w&&data[i+3]>127&&((data[i]*.299+data[i+1]*.587+data[i+2]*.114<cut)!==invert)
 if(active&&start<0)start=x
 if(!active&&start>=0){
 const key=start+':'+x
 let rect=previous.get(key)
 if(rect){rect[0][1]=rect[1][1]=-y-1}
 else{
 rect=[[start,-y-1],[x,-y-1],[x,-y],[start,-y]]
 paths.push(rect)
 }
 current.set(key,rect)
 start=-1
 }
 }
 previous=current
 }
 return paths
}
function path(p){return p.map(row=>'M'+row.map(([x,y])=>x+','+(-y)).join('L')+'Z').join('')}
// Keep the original cubic paths for SVG. Only the solid needs line segments.
let lastTrace
function vectorize(c,cut,invert){
 const key=[revision,c.width,c.height,cut,invert].join(':')
 if(lastTrace?.key===key)return lastTrace
 const ctx=c.getContext('2d')
 const frame=ctx.getImageData(0,0,c.width,c.height)
 const data=frame.data
 for(let i=0;i<data.length;i+=4){
  const brightness=data[i]*.299+data[i+1]*.587+data[i+2]*.114
  const foreground=data[i+3]>127 && (invert?brightness>=cut:brightness<cut)
  data[i]=data[i+1]=data[i+2]=foreground?0:255
  data[i+3]=255
 }
 ctx.putImageData(frame,0,0)
 const svg=wrapStart()(data,c.width,c.height)
 const {paths}=new SVGLoader().parse(svg)
 const contours=[]
 for(const path of paths){
  for(const sub of path.subPaths){
   const points=sub.getPoints(16).map(v=>[v.x,-v.y])
   if(points.length>=3)contours.push(points)
  }
 }
 if(!contours.length)throw Error('No symbol found. Adjust the threshold or trace light areas.')
 lastTrace={key,svg,contours}
 return lastTrace
}
function build(){
 const objects=[]
 function keep(o){objects.push(o);return o}
 function section(p){
 if(!p.length)throw Error('No outlines found. Adjust the image threshold or try another font.')
 return keep(new m.CrossSection(p,'NonZero'))
 }
 function fit(shape,k,y){
 const {min,max}=shape.bounds()
 return keep(keep(shape.scale([k,k])).translate([-(min[0]+max[0])*k/2,y-(min[1]+max[1])*k/2]))
 }
 try{
 const s=+$('size').value/100
 if(s<.1||s>4)throw Error('Choose 10–400%')
 $('dims').textContent=[60.71,148.73].map(n=>(n*s).toFixed(1)).join(' × ')+' mm · opening ≈ '+(40.8*s).toFixed(1)+' mm'
 const base=section(basePaths),c=document.createElement('canvas'),ctx=c.getContext('2d')
 let icon=$('art').value==='None'?null:section(symbol)
 $('settings').hidden=$('art').value!=='Custom'
 if(!$('settings').hidden){
 if(!img)throw Error('Add an image')
 const ratio=Math.min(1,+$('res').value/Math.max(img.naturalWidth,img.naturalHeight))
 c.width=Math.max(1,Math.round(img.naturalWidth*ratio))
 c.height=Math.max(1,Math.round(img.naturalHeight*ratio))
 ctx.drawImage(img,0,0,c.width,c.height)
 const result=vectorize(c,+$('cut').value,$('invert').checked)
 const raw=section(result.contours)
 if(raw.isEmpty())throw Error('Adjust threshold')
 const {min,max}=raw.bounds()
 icon=fit(raw,37.48/Math.max(max[0]-min[0],max[1]-min[1]),-48.87)
 $('trace').src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(result.svg)
 }
 $('slice').style.display=icon?'block':'none'
 if(icon){
 const r=+$('line').value/(2*s)
 const coverage=keep(keep(icon.offset(-r,'Round')).offset(r,'Round'))
 $('slice').setAttribute('viewBox','-21 28 42 42')
 $('slice').innerHTML='<path fill="#edcbc4" fill-rule="evenodd" d="'+path(icon.toPolygons())+'"/><path fill="#dc3636" fill-rule="evenodd" d="'+path(coverage.toPolygons())+'"/>'
 }
 c.width=1800
 c.height=300
 ctx.font='900 200px "'+$('font').value+'", sans-serif'
 const rows=$('words').value.split(/[|\n]/).map(t=>t.trim()).filter(Boolean)
 const n=rows.length,bottom=icon?-26:-54
 const k=Math.min(54/Math.max(...rows.map(t=>ctx.measureText(t).width)),22/150,(15-bottom-2.4*(n-1))/(150*n))
 if(!n||k*150<5)throw Error('Enter a short message')
 let text=null
 rows.forEach((t,i)=>{
 ctx.clearRect(0,0,c.width,c.height)
 ctx.fillText(t,20,225)
 const row=fit(section(trace(c,128)),k,(15+bottom)/2+((n-1)/2-i)*(150*k+2.4))
 if(text&&!keep(text.intersect(row)).isEmpty())throw Error('Text overlaps')
 text=text?keep(text.add(row)):row
 })
 const all=icon?keep(text.add(icon)):text
 if(!keep(all.subtract(base)).isEmpty()||icon&&!keep(text.intersect(icon)).isEmpty())throw Error('Artwork outside print area')
 function solid(shape,h){return keep(keep(shape.scale([s,s])).extrude(h))}
 const parts=[keep(keep(solid(base,2.4).translate([0,0,-2.4])).add(solid(keep(base.subtract(all)),.6))),solid(text,.6)]
 if(icon)parts.push(solid(icon,.6))
 let resources='',components=''
 if(Math.abs(parts.reduce((v,p)=>v+p.volume(),0)-base.area()*s*s*3)>.01)throw Error('Volume mismatch')
 for(const child of [...scene.children])if(child.isMesh){
 child.geometry.dispose()
 child.material.dispose()
 scene.remove(child)
 }
 parts.forEach((part,i)=>{
 const label=['Base','Text','Symbol'][i]
 const status=part.status()
 if(status.value!==0)throw Error(label+' mesh failed (Manifold code '+status.value+')')
 if(part.isEmpty())throw Error(label+' mesh is empty')
 const {vertProperties:v,triVerts:f}=part.getMesh()
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.BufferAttribute(v,3))
 geo.setIndex(new T.BufferAttribute(f,1))
 const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({flatShading:true,color:pickers[i].value}))
 mesh.userData.part=i
 mesh.scale.setScalar(1/s)
 scene.add(mesh)
 resources+='<object id="'+(i+2)+'" type="model" name="'+['Base','Text','Symbol'][i]+'" pid="1" pindex="'+i+'"><mesh><vertices>'
 for(let j=0;j<v.length;j+=3)resources+='<vertex x="'+(-v[j])+'" y="'+v[j+1]+'" z="'+Math.max(0,.6-v[j+2])+'"/>'
 resources+='</vertices><triangles>'
 for(let j=0;j<f.length;j+=3)resources+='<triangle v1="'+f[j]+'" v2="'+f[j+1]+'" v3="'+f[j+2]+'"/>'
 resources+='</triangles></mesh></object>'
 components+='<component objectid="'+(i+2)+'"/>'
 })
 xml='<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>'+resources+'<object id="6" type="model"><components>'+components+'</components></object></resources><build><item objectid="6"/></build></model>'
 draw()
 $('status').textContent='Drag to rotate · Scroll to zoom'
 $('save').disabled=false
 }catch(e){$('status').textContent=e.message;console.error(e)}
 finally{objects.reverse().forEach(o=>o.delete())}
}
$('svgSave').onclick=()=>{
 const a=document.createElement('a')
 a.href=$('trace').src
 a.download='symbol.svg'
 a.click()
}
$('save').onclick=()=>{
 const bytes=zipSync({
 '[Content_Types].xml':strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
 '_rels/.rels':strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/3dmodel.model"/></Relationships>'),
 '3D/3dmodel.model':strToU8(xml.replace('<resources>','<resources>'+palette()))
 },{level:1})
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([bytes]))
 a.download='Doorcard.3mf'
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
build()
