function fiber(x){
  return Math.round(4+2*Math.sin(x*.081)+1.6*Math.sin(x*.45)+1.8*Math.sin(x*1.72)+1.1*Math.sin(x*.017));
}
export function blankRoll(canvas){
  const c=canvas.getContext("2d");
  const data=c.createImageData(756,112);
  for(let x=0;x<756;x++){
    for(let y=Math.max(0,11-fiber(x));y<112;y++){
      const index=4*(y*756+x);
      const grain=Math.random()*13-7-(y%5===0?5:0);
      data.data.set([246+grain,241+grain,230+grain,255],index);
    }
  }
  c.putImageData(data,0,0);
}
export function thermalPrint(asset,visit,full=false) {
  const sheet=document.createElement("canvas");
  sheet.width=756;
  const extra=full?Math.max(0,visit.items.length-3)*39:0;
  sheet.height=948+extra;
  const ctx=sheet.getContext("2d",{willReadFrequently:true});
  let seed=210;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  ctx.fillStyle="#f8f3e8";
  ctx.fillRect(0,0,756,sheet.height);
  const photo=document.createElement("canvas");
  photo.width=329;photo.height=119;
  const image=photo.getContext("2d");
  image.fillStyle="#4e4942";
  image.fillRect(0,0,329,119);
  if(asset.naturalWidth) image.drawImage(asset,0,-52,329,219);
  const pixels=image.getImageData(0,0,329,119).data;
  const gray=new Float32Array(329*119);
  for(let i=0;i<gray.length;i++){
    gray[i]=Math.min(255,Math.max(0,(pixels[i*4]*.31+pixels[i*4+1]*.59+pixels[i*4+2]*.1-105)*1.35+112));
  }
  ctx.fillStyle="#2e2b27";
  for(let y=0;y<119;y++) for(let x=0;x<329;x++){
    const i=y*329+x;
    const value=gray[i]<128?0:255;
    if(!value)ctx.fillRect(49+x*2,36+y*2,1.99,1.99);
    const e=(gray[i]-value)/16;
    if(x<328)gray[i+1]+=7*e;
    if(y<118){
      if(x>0)gray[i+328]+=3*e;
      gray[i+329]+=5*e;
      if(x<328)gray[i+330]+=e;
    }
  }
  function write(str,x,y,size=36,align="left",bold=false){
    ctx.font=(bold?"bold ":"")+size+"px 'Courier New',monospace";
    ctx.textAlign=align;
    ctx.fillText(str,x,y,align==="center"?670:align==="left"?452:198);
  }
  const row=(a,b,y,size=36,bold=false)=>{
    write(a,48,y,size,"left",bold);
    write(b,708,y,size,"right",bold);
  };
  write("DOUBLE PORTION",378,338,54,"center",true);
  row("TABLE "+visit.table,visit.count.toUpperCase(),393,34,true);
  for(const y of [422,577+extra])for(let x=48;x<700;x+=25)ctx.fillRect(x,y,14,3);
  const items=visit.items;
  const count=full?items.length:Math.min(3,items.length);
  items.slice(0,count).forEach((item,index)=>{
    const y=463+index*39;
    if(!full && items.length>3)write("+"+(items.length-2)+" more · See details",48,y,29);
    else row(item.quantity+" × "+item.name,"¥"+item.cents/100,y,31,true);
  });
  row("PAID",visit.amount,653+extra,54,true);
  let x=74;
  while(x<682){
    const width=3*(1+Math.floor(random()*4));
    ctx.fillRect(x,698+extra,width,90);
    x+=width+3*(1+Math.floor(random()*3));
  }
  write("Order "+visit.ids.join("   •   "),378,829+extra,31,"center");
  write("Thank you for dining with us",378,896+extra,33,"center",true);
  const grain=ctx.getImageData(0,0,756,sheet.height);
  for(let y=0;y<sheet.height;y++){
    const band=random()*4+(y%5===0?5:0);
    for(let x=0;x<756;x++){
      const i=(y*756+x)*4;
      const noise=(random()-.5)*18-band+(grain.data[i]<110?random()*29:0);
      for(let c=0;c<3;c++)grain.data[i+c]+=noise;
      if(y<fiber(x)||y>sheet.height-1-fiber(x))grain.data[i+3]=0;
    }
  }
  ctx.putImageData(grain,0,0);
  ctx.fillStyle="rgba(88,74,58,.21)";
  for(let x=6;x<756;x+=18)ctx.fillRect(x,936+extra,7,2);
  return sheet;
}
