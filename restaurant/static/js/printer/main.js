import {thermalPrint,blankRoll} from "./ink.js";
import {Ticket,prepareRenderer} from "./paper.js";

export function openPrinter(data, {pay, take, close}) {
  const dialog=document.createElement("dialog");
  dialog.className="checkout-printer";
  dialog.setAttribute("aria-label","Table bill and receipt");
  const host=document.createElement("div");
  dialog.append(host);
  const shadow=host.attachShadow({mode:"open"});
  shadow.append(document.querySelector("#receipt-template").content.cloneNode(true));
  const root=shadow.querySelector("#dp-thermal-v2");
  document.body.append(dialog);
  dialog.showModal();
  let disposed=false, taking=false;
  const get=s=>root.querySelector(s);
  const stage=get(".dining"),machine=get("#terminal-v2"),canvas=get(".output"),grab=get(".grab");
  const details=get(".details"),breakdown=get(".breakdown"),action=get(".action"),exit=get(".exit");
  const media=matchMedia("(prefers-reduced-motion: reduce)");
  const picture=new Image();
  picture.src="/static/images/atelier/catalog/burger.webp";
  let draw,ink,phase="bill",paid=false,frame,previous=0;
  const track=get(".feed-track"),fill=get(".fill");
  let feed,progressBar;
  let ticket,dragId=null,grabOffset,slotY,w,h,lastPaint=0,fallStart,calm=0;
  const options={duration:3900};
  const roll=get(".roll");
  const leader=25;
  const overlap=6;
  let stub=0,releasePending=false,feedStart=0;

  const ids=data.order_ids;
  const visit={ids,items:data.items,table:data.table,count:ids.length+(ids.length===1?" order":" orders"),amount:"¥"+data.total_cents/100};
  get(".figure").lastChild.textContent=visit.amount.slice(1);
  get(".identity span").textContent="Table "+visit.table;
  get(".order-count").textContent=visit.count;
  details.firstChild.textContent=visit.count+" ";
  for(const id of ids){
    const lines=visit.items.filter(item=>item.order_id===id);
    const row=document.createElement("div");
    row.textContent="Order #"+id+" · ¥"+lines.reduce((sum,i)=>sum+i.cents,0)/100;
    breakdown.append(row);
    for(const line of lines){
      const item=document.createElement("p");
      item.textContent=line.quantity+" × "+line.name+" · ¥"+line.cents/100;
      breakdown.append(item);
    }
  }
  function error(message){
    get(".error").hidden=!message;
    get(".error").textContent=message;
  }
  blankRoll(roll.querySelector("canvas"));
  function rollLength(px){
    roll.style.height=Math.max(0,px)+"px";
  }
  function keepStub(){
    stub=21;
    rollLength(leader+overlap);
    if(!media.matches)roll.animate({height:[(leader+overlap)+"px","18px","21px"]},{duration:440,easing:"ease-out"});
    rollLength(stub);
  }
  function setup(){
    if(draw||disposed)return;
    ink=thermalPrint(picture,visit);
    draw=prepareRenderer(canvas,ink);
  }
  picture.decode().then(()=>{
    if(window.requestIdleCallback)window.requestIdleCallback(setup,{timeout:1000});
    else setTimeout(setup,0);
  }).catch(()=>{});
  function size(){
    w=stage.clientWidth;h=stage.clientHeight;
    const scale=Math.min(2.5,Math.max(1.6,devicePixelRatio));
    canvas.width=Math.round(w*scale);
    canvas.height=Math.round(h*scale);
  }
  function measureRoll(){
    slotY=machine.getBoundingClientRect().top-stage.getBoundingClientRect().top+16;

    const width=Math.min(246,machine.offsetWidth*.776,(slotY-leader-75)*756/948);

    roll.style.width=width+"px";
    return width;
  }
  function createTicket(){
    ticket?.geometry.dispose();
    const width=measureRoll();
    ticket=new Ticket(width,w/2,slotY-leader);
    Object.assign(grab.style,{left:(ticket.x-ticket.width/2)+"px",top:(ticket.y-ticket.height)+"px",width:ticket.width+"px",height:ticket.height+"px"});
  }
  function show(next){
    phase=next;
    stage.dataset.phase=next;
    stage.toggleAttribute("data-paid",paid);
    const busy=["submit","printing","fall"].includes(next);

    const holding=next==="ready";

    grab.hidden=!holding;
    details.disabled=busy;
    action.disabled=busy||paid;
    details.hidden=!paid||busy;
    get(".order-count").hidden=!details.hidden;
    exit.disabled=next==="submit"||taking;
    get(".take").hidden=!holding;
    get(".hint").hidden=paid;
    get(".lamp span").textContent=paid?"Paid":next==="submit"?"Pending":"Ready";
    get(".due").textContent=paid?"Total paid":"Table total";
    get(".save-copy").hidden=!["ready","done"].includes(next);
    get(".action span").textContent=next==="printing"?"Printing receipt…":paid?"Payment complete":next==="submit"?"Processing…":"Pay "+visit.amount;
    get(".live").textContent=({printing:"Payment recorded. Printing your receipt.",ready:"Payment complete. Drag the paper to take your receipt.",done:"Payment complete. Receipt taken."})[next]||"";
  }
  function snapDetails(open){
    breakdown.hidden=!open;
    stage.toggleAttribute("data-details",open);
    grab.hidden=open||phase!=="ready";
    details.setAttribute("aria-expanded",String(open));
  }
  function clear(){
    stopFeed();

    cancelAnimationFrame(frame);
    dragId=null;
    releasePending=false;
    stage.removeAttribute("data-lift");
    roll.getAnimations().forEach(anim=>anim.cancel());
    rollLength(stub);
    if(draw)draw(null);
    if(ticket){ticket.geometry.dispose();ticket=null}
  }
  function paint(){
    ticket.update();
    stage.toggleAttribute("data-lift",ticket.progress>0);
    draw(ticket,w,h,ticket.progress||ticket.falling?h+40:slotY);
  }
  function stopFeed(){
    if(feed)feed.onfinish=null;
    feed?.cancel();
    progressBar?.cancel();
    feed=progressBar=null;
  }
  function ready(){
    stopFeed();
    rollLength(leader+overlap);
    show("ready");
  }
  function startFeed(){
    const elapsed=feed?.currentTime??0;
    const duration=feed?.effect.getTiming().duration??options.duration;
    stopFeed();
    // The intact receipt moves as one layer until the customer grabs it.
    paint();
    if(media.matches){ready();return}
    const windowBox=track.parentElement;
    windowBox.style.setProperty("--slot",slotY+"px");
    windowBox.style.setProperty("--page-height",h+"px");
    windowBox.style.setProperty("--ticket-width",ticket.width+"px");
    windowBox.style.setProperty("--tail",(leader+overlap)+"px");
    const travel=ticket.height+leader-feedStart;
    const timing={duration,delay:375,fill:"both",easing:"cubic-bezier(.14,.04,.86,.96)"};
    feed=track.animate([{transform:"translate3d(0,"+travel+"px,0)"},{transform:"translate3d(0,0,0)"}],timing);
    progressBar=fill.animate([{transform:"translateX(-100%)"},{transform:"translateX(0)"}],timing);
    if(elapsed)feed.currentTime=progressBar.currentTime=elapsed;
    feed.onfinish=ready;
  }
  function loop(){
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(tick);
  }
  function tick(now){
    if(!ticket)return;
    if(phase==="fall"&&now-fallStart>1190){
      if(releasePending){releasePending=false;fall()}else finish();
      return;
    }
    if(phase==="ready"||phase==="fall"){
      const dt=Math.min(3,Math.max(1,Math.round((now-previous)/16.67)));
      if(now-lastPaint<11){loop();return}
      lastPaint=previous=now;
      for(let n=0;n<dt;n++)ticket.solve(now);
      paint();
      if(releasePending&&ticket.progress===1){
        releasePending=false;
        ticket.letGo();fall();return;
      }
      if(phase==="fall"||ticket.handle||calm++<28)loop();
    }
  }
  function print(){
    snapDetails(false);
    feedStart=stub;
    roll.getAnimations().forEach(anim=>anim.cancel());
    paid=true;
    show("printing");
    if(!draw)setup();

    createTicket();
    startFeed();
  }
  function finish(){
    clear();show("done");
  }
  function fall(){
    if(taking)return;
    taking=true;
    error("");
    take().catch(()=>{
      if(disposed)return;
      stub=data.stub?21:0;
      restore();
      error("Could not confirm collection. Check your connection and take the receipt again.");
    }).finally(()=>{taking=false;exit.disabled=false});
    keepStub();
    if(media.matches){finish();return}
    show("fall");
    fallStart=previous=performance.now();
    loop();
  }
  function tearByButton(){
    if(media.matches){fall();return}
    show("fall");
    cancelAnimationFrame(frame);
    const start=performance.now();
    ticket.hold(ticket.x+ticket.width*.37,ticket.y-ticket.height*.75);
    const {x,y}=ticket.handle;
    function tug(now){
      const f=Math.min(1,(now-start)/760);
      ticket.move(x+f*69,y-f*87);
      ticket.solve(now);ticket.solve(now);paint();
      if(f<1){frame=requestAnimationFrame(tug);return}
      ticket.requested=1;
      releasePending=true;
      fallStart=now;
      loop();
    }
    frame=requestAnimationFrame(tug);
  }
  grab.onclick=e=>{
    if(e.detail===0&&phase==="ready"&&dragId===null)tearByButton();
  };
  function restore(){
    clear();
    error("");
    paid=true;
    setup();
    createTicket();
    paint();
    ready();
  }
  action.onclick=async()=>{
    if(phase!=="bill"||paid)return;
    error("");
    snapDetails(false);
    show("submit");
    try{
      const payment=await pay();
      if(disposed)return;
      if(payment.already_paid)restore();
      else print();
    }catch(err){
      if(disposed)return;
      if(paid){show("done");error("Payment complete. Reopen your receipt to view it.");return}
      show("bill");
      if(err.status===409)action.disabled=true;
      error(err.message);
    }
  };
  details.onclick=()=>{
    if(!details.disabled&&dragId===null)snapDetails(breakdown.hidden);
  };
  get(".take").onclick=()=>{
    if(phase==="ready"&&dragId===null){snapDetails(false);tearByButton()}
  };
  exit.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(exit.disabled)e.preventDefault()};
  get(".save-copy").onclick=()=>{
    if(!ink||!paid)return;
    const link=document.createElement("a");
    link.download="Double-Portion-"+visit.table+"-"+visit.ids[0]+".png";
    link.href=(visit.items.length>3?thermalPrint(picture,visit,true):ink).toDataURL("image/png");
    link.click();
  };
  grab.onpointerdown=e=>{
    if(phase!=="ready"||dragId!==null||e.button!==0)return;
    e.preventDefault();dragId=e.pointerId;
    grab.setPointerCapture(dragId);
    grabOffset=stage.getBoundingClientRect();
    ticket.hold(e.clientX-grabOffset.left,e.clientY-grabOffset.top);
    previous=performance.now();loop();
  };
  grab.onpointermove=e=>{
    if(e.pointerId!==dragId)return;
    ticket.move(e.clientX-grabOffset.left,e.clientY-grabOffset.top);
  };
  function release(e){
    if(e.pointerId!==dragId||!ticket)return;
    dragId=null;
    if(e.type==="pointerup")ticket.move(e.clientX-grabOffset.left,e.clientY-grabOffset.top);
    if(ticket.requested===1 && ticket.progress<1){
      releasePending=true;
      show("fall");
      fallStart=performance.now();
      loop();return;
    }
    if(ticket.letGo()){fall();return}
    calm=0;loop();
  }
  grab.onpointerup=grab.onlostpointercapture=grab.onpointercancel=release;
  const observer=new ResizeObserver(()=>{
    if(w===stage.clientWidth&&h===stage.clientHeight)return;
    size();
    measureRoll();
    if(phase==="fall"){
      if(releasePending)fall();
      else if(ticket?.handle){restore();return}
      finish();return;
    }
    const paperVisible=phase==="ready"||phase==="printing";

    if(paperVisible){
      dragId=null;createTicket();
      if(phase==="printing")startFeed();
      else{paint();ready();grab.hidden=!breakdown.hidden}
    }
  });
  observer.observe(stage);
  dialog.onclose=()=>{
    disposed=true;
    observer.disconnect();
    clear();
    draw?.dispose?.();
    dialog.remove();
    close();
  };
  stub=data.stub?21:0;
  size();
  show("bill");
  measureRoll();
  rollLength(stub);
  if(data.paid_at)restore();
  return {
    id:data.bill_id,
    sync(latest){
      if(disposed||taking||phase==="submit")return;
      if(!latest){
        if(phase!=="done"&&phase!=="fall"){clear();paid=true;stub=21;rollLength(stub);show("done")}
      }else if(latest.paid_at&&!paid)restore();
    },
    dismiss:()=>dialog.close()
  };
}
