import {PlaneGeometry,Vector3} from "./geometry.js";

const nx=24, ny=20;
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
const index=(x,y)=>x+(nx+1)*y;
const length=(x,y)=>Math.hypot(x,y);
export class Ticket {
  constructor(width,slotX,slotY){
    this.width=width;
    this.height=width*948/756;
    this.x=slotX;
    this.y=slotY;
    this.geometry=new PlaneGeometry(this.width,this.height,nx,ny);
    this.nodes=[];
    this.bonds=[];
    this.progress=0;
    this.requested=0;
    this.side=1;
    this.handle=null;
    this.falling=false;
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const u=i/nx,v=j/ny;
      const base=new Vector3(slotX+(u-.5)*width,slotY-(1-v)*this.height,0);
      const node={u,v,base,p:base.clone(),prev:base.clone(),fixed:j===ny};
      this.nodes.push(node);
      const link=(a,b,k)=>{
        if(a<0||a>nx||b<0)return;
        const other=this.nodes[index(a,b)];
        this.bonds.push({node,other,rest:other.base.distanceTo(base),k});
      };
      link(i-1,j,1);link(i,j-1,1);
      link(i-1,j-1,.76);link(i+1,j-1,.76);
      link(i-2,j,.51);link(i,j-2,.48);
    }
    this.feed(1,0);
  }
  feed(amount,t){
    for(const {p,prev,base,u,v} of this.nodes){
      const visible=Math.max(0,amount-v);
      const wave=Math.sin(visible*6.4+u*1.3+t*.006);
      p.x=base.x+visible*wave*1.4;
      p.y=base.y+(1-amount)*this.height+visible*(Math.sin(u*4.1)*1.6+wave*1.2);
      p.z=visible*(10+Math.cos(u*5)*3+wave*3)+Math.sin(visible*3.14)*9;
      prev.copy(p);
    }
  }
  hold(x,y){
    let nearest, best=Infinity;
    for(const n of this.nodes){
      const d=length(n.p.x-x,n.p.y-y);
      if(d<best){best=d;nearest=n}
    }
    this.handle={node:nearest,x,y,startX:x,startY:y,vx:0,vy:0,time:performance.now(),target:nearest.p.clone(),origin:nearest.p.clone()};
    if(!this.progress)this.side=x<this.x?-1:1;
    this.handle.initial=this.progress;
  }
  move(x,y){
    const h=this.handle;
    if(!h)return;
    const now=performance.now();
    const scale=16.67/Math.max(now-h.time,9);
    h.vx=.6*h.vx+.4*(x-h.x)*scale;
    h.vy=.6*h.vy+.4*(y-h.y)*scale;
    h.x=x;h.y=y;h.time=now;
    const dx=x-h.startX,dy=y-h.startY;
    if(this.requested===0 && Math.abs(dx)>14 && Math.abs(h.startX-this.x)<32)this.side=dx<0?-1:1;
    const distance=length(dx,dy);
    const pulled=clamp((distance-29)/Math.min(78,this.width*.32),0,1);
    this.requested=Math.max(this.requested,Math.min(1,h.initial+pulled));
    const elastic=.48+.52*this.progress;
    h.target.set(h.origin.x+dx*elastic,h.origin.y+dy*elastic,Math.min(61,distance*.72));
  }
  letGo(){
    const h=this.handle;
    this.handle=null;
    if(this.progress<1)return false;
    this.falling=true;
    const momentum=h?Math.max(0,1-(performance.now()-h.time)/120):0;
    const vx=clamp((h?.vx||0)*momentum,-14,14);
    const vy=clamp((h?.vy||0)*momentum,-12,12);
    const spin=this.side*.036+vx*.0015;
    for(const {p,prev,base,v} of this.nodes){
      const rx=base.x-this.x,ry=base.y-this.y+this.height*.5;
      prev.set(p.x-(vx+this.side*1.1-ry*spin),p.y-(vy-3.8+rx*spin),p.z-3*Math.sin(v*4));
    }
    return true;
  }
  solve(time){
    this.progress=Math.min(this.requested,this.progress+.048);
    const h=this.handle;
    const tracking=!!h;
    for(const n of this.nodes){
      const {base,p,prev,u,v}=n;
      const edge=this.side>0?1-u:u;
      n.fixed=v===1&&this.progress<1&&edge>=this.progress;
      if(n.fixed){p.copy(base);prev.copy(base);continue}
      const drag=this.falling?.985:tracking?.86:.79;
      const a=p.x,b=p.y,c=p.z;
      p.x+=(a-prev.x)*drag;
      p.y+=(b-prev.y)*drag;
      p.z+=(c-prev.z)*drag;
      prev.set(a,b,c);
      if(this.falling){
        p.y+=.49;
        p.x+=.10*Math.cos(time*.011+v*3);
        p.z+=Math.sin(u*3+v*4+time*.008)*.68;
      }else if(tracking&&this.progress===1){
        const angle=clamp((h.x-h.startX)*.0027,-.38,.38);
        const rx=base.x-h.node.base.x,ry=base.y-h.node.base.y;
        const desiredX=h.target.x+rx*Math.cos(angle)-ry*Math.sin(angle);
        const desiredY=h.target.y+rx*Math.sin(angle)+ry*Math.cos(angle);
        p.x+=(desiredX-p.x)*.041;
        p.y+=(desiredY-p.y)*.041+.13;
        p.z+=(h.target.z+Math.sin(v*4+time*.005)*14-p.z)*.027;
      }else{
        const stiffness=tracking?.027:.113;
        const wave=(1-v)*(Math.cos(u*5)*3+12)+Math.sin(v*Math.PI)*10;
        const loose=Math.max(0,this.progress-edge);
        const curl=loose*(tracking?1:.30)*v*v;
        p.x+=(base.x+this.side*curl*13-p.x)*stiffness;
        p.y+=(base.y-p.y)*stiffness;
        p.z+=(wave+curl*32-p.z)*stiffness;
        if(loose>0 && v>.74){
          const lift=loose*(tracking?62:20)*(v-.74)/.26;
          p.y+=(base.y-lift-p.y)*.27;
        }
      }
    }
    for(let k=0;k<6;k++){
      if(h&&!h.node.fixed)h.node.p.lerp(h.target,.77);
      for(const {node:a,other:b,rest,k:strength} of this.bonds){
        if(a.fixed&&b.fixed)continue;
        const x=b.p.x-a.p.x,y=b.p.y-a.p.y,z=b.p.z-a.p.z;
        const dist=Math.sqrt(x*x+y*y+z*z)||1;
        const amt=(dist-rest)*strength/(dist*(a.fixed||b.fixed?1:2));
        if(!a.fixed){a.p.x+=x*amt;a.p.y+=y*amt;a.p.z+=z*amt}
        if(!b.fixed){b.p.x-=x*amt;b.p.y-=y*amt;b.p.z-=z*amt}
      }
    }
  }
  update(){
    const pos=this.geometry.attributes.position;
    this.nodes.forEach(({p},i)=>pos.setXYZ(i,p.x,p.y,p.z));
    this.geometry.computeVertexNormals();
  }
}

export function prepareRenderer(canvas,ink){
  const gl=canvas.getContext("webgl",{alpha:true,antialias:true,premultipliedAlpha:false,preserveDrawingBuffer:true});
  if(!gl)return flatRenderer(canvas,ink);
  const program=gl.createProgram();
  function add(type,src){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,src);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  add(gl.VERTEX_SHADER,`
    attribute vec3 position,normal;
    attribute vec2 uv;
    uniform vec2 size;
    varying vec2 tex;
    varying float light,py;
    void main(){
      vec2 xy=position.xy/size*2.-1.;
      gl_Position=vec4(xy.x,-xy.y,-position.z/1800.,1.);
      tex=vec2(uv.x,1.-uv.y);
      vec3 n=normalize(normal);
      light=.58+.42*abs(dot(n,normalize(vec3(.49,.33,-1.))))+.045;
      py=position.y;
    }`);
  add(gl.FRAGMENT_SHADER,`
    precision mediump float;
    varying vec2 tex;
    varying float light,py;
    uniform sampler2D ink;
    uniform float edge;
    void main(){
      if(py>edge)discard;
      vec4 pixel=texture2D(ink,tex);
      if(pixel.a<.97)discard;
      float shade=1.-.43*smoothstep(edge-19.,edge,py);
      gl_FragColor=vec4(pixel.rgb*light*shade,1.);
    }`);
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const texture=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,texture);
  for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,ink);
  const attrs=["position","normal","uv"].map(name=>({name,buffer:gl.createBuffer(),loc:gl.getAttribLocation(program,name)}));
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  const size=gl.getUniformLocation(program,"size"),edge=gl.getUniformLocation(program,"edge");
  const render=(ticket,w,h,limit)=>{
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    if(!ticket)return;
    gl.uniform2f(size,w,h);
    gl.uniform1f(edge,limit);
    const geometry=ticket.geometry;
    for(const {name,buffer,loc} of attrs){
      const attr=geometry.attributes[name];
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,attr.array,gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(loc,attr.itemSize,gl.FLOAT,false,0,0);
      gl.enableVertexAttribArray(loc);
    }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,geometry.index.array,gl.STATIC_DRAW);
    gl.drawElements(gl.TRIANGLES,geometry.index.count,gl.UNSIGNED_SHORT,0);
  };
  render.dispose=()=>gl.getExtension("WEBGL_lose_context")?.loseContext();
  return render;
}

function flatRenderer(canvas,ink){
  const c=canvas.getContext("2d");
  return (ticket,w,h,limit)=>{
    c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,canvas.width,canvas.height);
    if(!ticket)return;
    c.save();
    c.scale(canvas.width/w,canvas.height/h);
    c.beginPath();c.rect(0,0,w,limit);c.clip();
    const nodes=ticket.nodes;
    const col=ink.width/nx,row=ink.height/ny;
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const a=nodes[index(i,j)].p,b=nodes[index(i+1,j)].p,d=nodes[index(i,j+1)].p;
      c.save();
      c.transform((b.x-a.x)/col,(b.y-a.y)/col,(d.x-a.x)/row,(d.y-a.y)/row,a.x,a.y);
      c.drawImage(ink,i*col,j*row,col,row,0,0,col+2.7,row+2.7);
      const shade=clamp((b.z-a.z)*.016+(d.z-a.z)*.01,0,.45);
      if(shade>.02){c.fillStyle="rgba(35,22,9,"+shade+")";c.fillRect(0,0,col+1,row+1)}
      c.restore();
    }
    c.restore();
  };
}
