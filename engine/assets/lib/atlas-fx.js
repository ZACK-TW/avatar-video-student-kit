/**
 * atlas-fx.js (v6.10 — promoted from CLAUDE/ART_STYLE_RESERCH/research/atlas-fx.js + motifs.js)
 * 45 款零依賴、100% 確定性 Canvas2D 平面美學與 Photoshop 合成核心引擎 + 12 風格幾何結構母題（Browser Global + CommonJS）：
 *   - AtlasFX.texture(g, 1..9)      : 9 款印刷與物理材質紋理
 *   - AtlasFX.glyph(mask, 1..6)     : 6 款實驗展示字
 *   - AtlasFX.mix(1..18, opts)      : 18 款 Photoshop 等級圖層合成（強制五官淨空 face guard）
 *   - AtlasFX.transition(g, 1..12)  : 12 款時間性平面落版轉場（TR01–TR12）
 *   - AtlasFX.motif / AtlasMotif    : 12 種風格專屬前景/背景幾何結構母題（S01–S12）
 */
/* Browser Canvas2D reference implementation. Inputs are immutable full-frame canvases.
   Coordinates in pixels, time in [0,1]. No mutable RNG or previous-frame state. */
globalThis.AtlasFX=(()=>{
'use strict';
const sat=x=>Math.max(0,Math.min(1,x)),tau=Math.PI*2;
function rand(i,seed=17){let x=Math.imul(i+1,0x9e3779b1)^seed;x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b);return ((x^(x>>>16))>>>0)/4294967296}
function ease(t,[a,b,c,d]){
 t=sat(t);if(!t||t===1)return t;
 const B=(u,p,q)=>3*u*(1-u)*((1-u)*p+u*q)+u*u*u;
 let l=0,h=1;for(let i=0;i<25;i++){const u=(l+h)/2;if(B(u,a,c)<t)l=u;else h=u}
 return B((l+h)/2,b,d);
}
function surface(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c.getContext('2d')}
function scope(g,fn){g.save();try{fn()}finally{g.restore()}}
function poly(g,pts){g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath()}
function box(g,r,fn){scope(g,()=>{g.beginPath();g.rect(...r);g.clip();fn()})}
function guard(g,face,fn){if(!face)return fn();scope(g,()=>{const p=new Path2D();p.rect(0,0,g.canvas.width,g.canvas.height);p.rect(...face);g.clip(p,'evenodd');fn()})}
function dot(g,x,y,r){g.beginPath();g.arc(x,y,Math.max(0,r),0,tau);g.fill()}
function texture(g,k,{seed=17,ink='#191920',accent='#df4323',p=1,step,face}={}){
 const {width:w,height:h}=g.canvas,s=Math.min(w,h)/1080,d=step||12*s,R=i=>rand(i,seed);
 scope(g,()=>guard(g,face,()=>{
 g.fillStyle=g.strokeStyle=ink;g.lineWidth=2*s;
 if(k===1||k===4){g.globalAlpha=k===1?.11:.19;g.globalCompositeOperation='multiply';
  for(let i=0;i<w*h/(k===1?48:28)/s/s;i++){const x=w*R(3*i),y=h*R(3*i+1);g.fillStyle=k===4&&i%2?accent:ink;g.fillRect(x+(k===4?3*s:0),y+(k===4?2*s:0),s*(1+R(3*i+2)*(k===1?6:2)),s)}}
 else if(k===2){for(let y=0;y<h+d;y+=d/Math.SQRT2)for(let x=(Math.round(y*Math.SQRT2/d)%2)*d/Math.SQRT2;x<w;x+=d*Math.SQRT2)dot(g,x,y,d*.39*Math.sqrt(sat(1-x/w)))}
 else if(k===3){for(let x=-h;x<w;x+=step||7*s){g.beginPath();g.moveTo(x,0);g.lineTo(x+h,h);g.stroke()}}
 else if(k===5){g.globalAlpha=.14;for(let i=0;i<16;i++){const x=w*R(i),y=h*R(i+30);g.fillStyle=i%2?ink:'#fff';poly(g,[[x,y],[x+w*.28,y-h*.21],[x+w*.13,y-h*.05]]);g.fill()}}
 else if(k===6){g.globalAlpha=.29;for(let i=0;i<320;i++){let x=w*R(i),y=h*R(i+400);g.beginPath();g.moveTo(x,y);for(let j=0;j<7;j++)g.lineTo(x+=s*(R(i*8+j)-.42)*15,y+=s*R(i*8+j+10)*9);g.stroke()}}
 else if(k===7){for(let r=d;r<Math.hypot(w,h)/2+d;r+=d){g.beginPath();g.arc(w/2,h/2,r,0,tau);g.stroke()}}
 else if(k===8){for(let i=0;i<18;i++){let y=h*(.36+.28*R(i));g.lineWidth=s*(2+12*R(i+22));g.beginPath();g.moveTo(0,y);g.quadraticCurveTo(w*p*.5,y-h*.08*p,w*p,y+.18*h*p*p);g.stroke()}}
 else if(k===9){let q=g.createRadialGradient(w*(.3+.4*p),h*.42,0,w/2,h/2,Math.hypot(w,h)*.55);q.addColorStop(0,'#fff7db44');q.addColorStop(1,'#120f2266');g.fillStyle=q;g.fillRect(0,0,w,h)}
 else throw RangeError('T'+k);
 }));
}
// G1..6. Feed a tight transparent glyph raster, already shaped by the target font.
function glyph(mask,k,{ink='#17171c',paper='#f6f1df',accent='#f33d36',p=1,seed=17}={}){
 const {width:w,height:h}=mask,g=surface(w,h),s=Math.min(w,h)/300;
 const paint=(color,x=0,y=0)=>{let z=surface(w,h);z.drawImage(mask,0,0);z.globalCompositeOperation='source-in';z.fillStyle=color;z.fillRect(0,0,w,h);g.drawImage(z.canvas,x,y)};
 const pattern=n=>{let z=surface(w,h);texture(z,n,{ink,step:7*s,seed});return g.createPattern(z.canvas,'repeat')};
 if(k===1){g.globalAlpha=.16;paint(ink);g.globalAlpha=1;let x=w*(p*.75-.12);poly(g,[[x,0],[x+w*.58,0],[x+w*.33,h],[x-w*.25,h]]);g.clip();paint(ink)}
 else if(k===2){for(let j=0;j<2;j++)box(g,[w*j/2,0,w/2,h],()=>{let q=g.createLinearGradient(w*j,0,w*(1-j),h);q.addColorStop(0,paper);q.addColorStop(.48,ink);q.addColorStop(.5,accent);q.addColorStop(1,paper);paint(q)})}
 else if(k===3){let z=surface(w,h);for(let r=14;r>=2;r-=3){z.globalCompositeOperation=(14-r)%6?'destination-out':'source-over';for(let i=0;i<48;i++)z.drawImage(mask,Math.cos(tau*i/48)*r*s,Math.sin(tau*i/48)*r*s)}
  g.drawImage(z.canvas,0,0);g.globalCompositeOperation='source-in';g.fillStyle=ink;g.fillRect(0,0,w,h)}
 else if(k===4){paint(pattern(3));box(g,[0,0,w/2,h],()=>paint(ink))}
 else if(k===5){paint(accent,6*s,4*s);g.globalCompositeOperation='multiply';paint(ink);paint(pattern(3),-3*s,0)}
 else if(k===6){const a=surface(10,12);a.drawImage(mask,0,0,10,12);const v=a.getImageData(0,0,10,12).data;g.fillStyle=ink;for(let j=0;j<120;j++)if(v[4*j+3]>72&&rand(j,seed)<=p)g.fillRect(j%10*w/10,Math.floor(j/10)*h/12,w*.096,h*.08)}
 else throw RangeError('G'+k);
 return g.canvas;
}
// C1..18. face includes clearance. The final restore preserves the clean base under every effect.
function mix(k,{bg,person,type,art=bg,front=type,face,roi=face,seed=17,p=1,ink='#151515',accent='#e83932',strips=[]}){
 const {width:w,height:h}=bg,s=Math.min(w,h)/1080,g=surface(w,h),clean=surface(w,h);
 if(!face||!roi)throw Error('face and roi required');
 const [x,y,b,a]=roi,D=(im,dx=0,dy=0)=>g.drawImage(im,dx,dy),blend=(mode,im,alpha=1,dx=0,dy=0)=>scope(g,()=>{g.globalCompositeOperation=mode;g.globalAlpha=alpha;D(im,dx,dy)});
 const clipArt=(m,img)=>{let z=surface(w,h);z.drawImage(m,0,0);z.globalCompositeOperation='source-in';z.drawImage(img,0,0);return z.canvas};
 clean.drawImage(bg,0,0);clean.drawImage(person,0,0);D(bg);
 if(k===1){D(type);D(person);D(clipArt(front,type))}
 else if(k===2){D(person);blend('difference',type)}
 else if(k===3){D(person);box(g,[0,0,w/2,h],()=>D(front));box(g,[w/2,0,w/2,h],()=>D(clipArt(type,art)))}
 else if(k===4){D(person);blend('multiply',type,.68)}
 else if(k===5||k===6){g.clearRect(0,0,w,h);scope(g,()=>{g.filter=k===5?'grayscale(1) blur('+12*s+'px)':'grayscale(1)';D(clean.canvas)});box(g,roi,()=>D(clean.canvas));g.strokeStyle='#fff';g.lineWidth=3*s;g.strokeRect(x,y,b,a);if(k===5)for(let u of [x,x+b])for(let v of [y,y+a]){g.fillStyle='#fff';g.fillRect(u-8*s,v-8*s,16*s,16*s)}}
 else if(k===7){D(type);D(person);D(front)}
 else if(k===8){let z=surface(w,h);for(let j=0;j<32;j++)z.drawImage(person,12*s*Math.cos(tau*j/32),12*s*Math.sin(tau*j/32));z.globalCompositeOperation='source-in';z.fillStyle='#fff';z.fillRect(0,0,w,h);D(z.canvas);D(person);D(type)}
 else if(k===9){for(let i=0;i<3;i++)box(g,[0,h*i/3,w,h/3],()=>D(person,(i-1)*32*s*p));D(front)}
 else if(k===10||k===11){blend('multiply',art,.72,k===10?-28*s:3*s,k===10?-6*s:2*s);if(k===10)blend('screen',front,.6,24*s,8*s);D(person);blend('multiply',type)}
 else if(k===12){D(person);g.strokeStyle=g.fillStyle=accent;g.lineWidth=2*s;g.beginPath();g.ellipse(x+b/2,y+a/2,b/2,a/2,0,0,tau);g.stroke();g.beginPath();g.moveTo(x,y);g.lineTo(x+b,y-a*.25);g.lineTo(w*.94,y-a*.25);g.stroke();dot(g,x,y,5*s);D(type)}
 else if(k===13){let z=surface(Math.ceil(w/(10*s)),Math.ceil(h/(10*s)));z.drawImage(person,-z.canvas.width*.4,-z.canvas.height*.4,z.canvas.width*1.8,z.canvas.height*1.8);const v=z.getImageData(0,0,z.canvas.width,z.canvas.height).data;g.fillStyle=ink;for(let i=0;i<v.length;i+=4)dot(g,(i/4%z.canvas.width)*10*s,Math.floor(i/4/z.canvas.width)*10*s,4.7*s*Math.sqrt((1-(v[i]+v[i+1]+v[i+2])/765)*v[i+3]/255));D(person);D(type)}
 else if(k===14){D(person);for(let i=0;i<4;i++)scope(g,()=>{g.translate([0,w,w,0][i],[0,0,h,h][i]);g.rotate(i*Math.PI/2);let L=i%2?h:w;g.drawImage(type,0,0,w,.1*h,0,0,L,.1*h)})}
 else if(k===15){D(person);for(let j=8;j>0;j--)blend('source-over',type,.075*(1-p),-j*9*s*(1-p));D(type);g.fillStyle=accent;poly(g,[[x,y],[x+11*s,y+35*s],[x+29*s,y+23*s]]);g.fill()}
 else if(k===16){D(person);for(let i=0;i<4;i++)box(g,[0,i*h/4,w,h/4],()=>{const im=strips[i]||art;g.drawImage(im,x,y,b,a,0,h*i/4,w,h/4)});for(let u=0;u<w;u+=24*s)box(g,[u,0,7*s,h],()=>D(person))}
 else if(k===17){D(person);g.shadowColor='#24190866';g.shadowBlur=5*s;g.shadowOffsetY=5*s;D(art);g.shadowColor='transparent';D(type)}
 else if(k===18){D(person);blend('overlay',art,.35);blend('screen',front,.28);D(type)}
 else throw RangeError('C'+k);
 box(g,face,()=>{g.clearRect(0,0,w,h);D(clean.canvas)});return g.canvas;
}
// TR1..12. Both inputs opaque. Supply a stroke-centred glyph for TR7.
function transition(g,k,A,B,t,{seed=17,accent='#e44325',ink='#13141a',mask,focus=[.5,.5]}={}){
 const {width:w,height:h}=g.canvas,p=sat(t),s=Math.min(w,h)/1080;
 scope(g,()=>{
 g.resetTransform();g.globalAlpha=1;g.globalCompositeOperation='source-over';g.filter='none';g.clearRect(0,0,w,h);
 const draw=(im,x=0,y=0)=>g.drawImage(im,x,y,w,h);
 if(!p||p===1){draw(p?B:A);return}
 draw(A);g.fillStyle=accent;
 if(k===1||k===2){const sl=h*(k===1?.16:.42),x=-sl+(w+2*sl)*p;
  scope(g,()=>{poly(g,[[0,0],[x+sl,0],[x-sl,h],[0,h]]);g.clip();draw(B)});
  g.strokeStyle=accent;for(let j=0;j<(k===1?18:1);j++){let o=k===1?(rand(j,seed)-.5)*62*s:0;g.lineWidth=(k===1?4:16)*s;g.beginPath();g.moveTo(x+sl+o,0);g.lineTo(x-sl+o,h);g.stroke()}}
 else if(k===3){if(p>=.5)draw(B);let d=w*sat(Math.min(p,1-p)*2.4);g.fillRect((w-d)/2,0,d,h)}
 else if(k===4){for(let j=0;j<8;j++)box(g,[w*j/8,0,w/8*sat(1.35*p-.05*j)+.5,h],()=>draw(B))}
 else if(k===5){
  draw(B);
  const remaining=w*(1-p)/2;
  box(g,[0,0,remaining,h],()=>draw(A,-p*w/2,0));
  box(g,[w-remaining,0,remaining,h],()=>draw(A,p*w/2,0));
 }
 else if(k===6){draw(A,0,-p*h);draw(B,0,(1-p)*h)}
 else if(k===7){if(!mask)throw Error('TR7 requires glyph mask');let z=surface(w,h),q=p*2;
  if(q>=1){draw(B);g.globalAlpha=sat(2-q);g.fillRect(0,0,w,h)}
  else{let m=.1+8*q*q;z.drawImage(mask,w/2-focus[0]*w*m,h/2-focus[1]*h*m,w*m,h*m);z.globalCompositeOperation='source-in';z.fillStyle=accent;z.fillRect(0,0,w,h);g.drawImage(z.canvas,0,0);g.globalAlpha=sat((q-.8)*5);g.fillRect(0,0,w,h)}}
 else if(k===8){g.fillStyle=ink;g.fillRect(0,0,w,h);let d=Math.abs(2*p-1)*(w*.5+h*.25),v=(p<.5?1:-1)*Math.min(h*.24,w*.24);poly(g,[[w/2-d+v,0],[w/2+d+v,0],[w/2+d-v,h],[w/2-d-v,h]]);g.clip();draw(p<.5?A:B)}
 else if(k===9){draw(B);let x=p*(w+16*s);g.beginPath();g.moveTo(w,0);for(let j=0;j<=100;j++)g.lineTo(x-12*s*rand(j,seed),j*h/100);g.lineTo(w,h);g.closePath();g.clip();draw(A,x,0)}
 else if(k===10){const v=.21*h;for(let j=0;j<4;j++){let u=sat(p*1.3-.1*j),x=-v-40*s+u*(w+2*v+80*s);box(g,[0,j*h/4,w,h/4+1],()=>{scope(g,()=>{poly(g,[[0,0],[x+v,0],[x-v,h],[0,h]]);g.clip();draw(B)});g.strokeStyle=j%2?ink:accent;g.lineWidth=60*s;g.beginPath();g.moveTo(x+v,0);g.lineTo(x-v,h);g.stroke()})}}
 else if(k===11){if(p>=.5)draw(B);let d=36*s,r=d*.84*(1-Math.abs(2*p-1));for(let j=0;j<=h/d+1;j++)for(let x=-d+(j%2)*d/2;x<=w+d;x+=d)dot(g,x,j*d,r)}
 else if(k===12){let x=focus[0]*w,y=focus[1]*h;const r=[x*(1-p),y*(1-p),w*p,h*p];box(g,r,()=>draw(B));g.strokeStyle=accent;g.lineWidth=4*s;g.strokeRect(...r)}
 else throw RangeError('TR'+k);
 });
}
return {rand,ease,scope,box,guard,dot,poly,surface,texture,glyph,mix,transition};
})();

// Style-specific construction studies. All local coordinates are relative to the supplied rectangle.
globalThis.AtlasMotif=(g,id,rect,colors,p,layer,face)=>{
 const F=AtlasFX,[x,y,w,h]=rect,[paper,ink,accent]=colors,m=Math.min(w,h),pi=Math.PI;
 const fill=(c,...r)=>{g.fillStyle=c;g.fillRect(...r)};
 const circle=(c,a,b,r)=>{g.fillStyle=c;F.dot(g,a,b,r)};
 const shape=(c,pts)=>{F.poly(g,pts);g.fillStyle=c;g.fill()};
 const line=(c,d,a,b,u,v)=>{g.strokeStyle=c;g.lineWidth=d;g.beginPath();g.moveTo(a,b);g.lineTo(u,v);g.stroke()};
 const text=(t,c,n,a,b)=>{g.font='900 '+n+'px Arial,sans-serif';g.fillStyle=c;g.fillText(t,a,b)};
 F.guard(g,layer==='front'?face:null,()=>F.box(g,rect,()=>{
  g.translate(x,y);
  if(layer==='back'){
   switch(id){
   case 'S01':
    fill(paper,0,0,w,h);circle(accent,w*.68,h*.34,m*.49*p);
    g.globalCompositeOperation='multiply';circle('#2a83ac',w*.24,h*.54,m*.39);
    for(let i=0;i<13;i++)line(ink,3,w*i/24,h*.59,w*i/24,h);
    break;
   case 'S02':
    fill(ink,0,0,w,h);text('120',paper,m*.42,-m*.015,h*.34);
    g.translate(w*.5,h*.6);g.rotate(-.65);
    ['#efbb45',accent,'#c52336','#5e5085','#238498'].forEach((c,i)=>fill(c,-w*1.4,i*m*.07,w*2.8*p,m*.068));break;
   case 'S03':
    fill('#423f3c',0,0,w,h);shape('#d5ccb9',[[w*(.1+.4*p),0],[w*1.2,0],[w*.48,h],[-w*.3,h]]);
    g.font='900 '+h*.86+'px PMingLiU,serif';g.fillStyle='#1c1c1c66';g.fillText('光',-w*.18,h*.76);break;
   case 'S04':
    fill(ink,0,0,w,h);g.strokeStyle=accent;g.lineWidth=m*.009;
    for(let i=0;i<8;i++)g.strokeRect(w*.08+i*m*.026,h*.08+i*m*.026,w*.85-i*m*.052,h*.84-i*m*.052);
    break;
   case 'S05':
    fill(paper,0,0,w,h);circle(accent,w*.52,h*.34,m*(.65-.22*p));shape(ink,[[0,h*.8],[w,h*.45],[w,h],[0,h]]);break;
   case 'S06':
    fill(accent,0,0,w,h);
    for(let i=0;i<41;i++){let a=i*2*pi/41,r=m*(.22+.26*F.rand(i,24));shape(ink,[[w/2+r*Math.cos(a),h*.42+r*Math.sin(a)],[w/2+h*2*Math.cos(a-.03),h*.42+h*2*Math.sin(a-.03)],[w/2+h*2*Math.cos(a+.03),h*.42+h*2*Math.sin(a+.03)]])}
    break;
   case 'S07':
    fill('#aea6ad',0,0,w,h);g.font='bold '+w*.32+'px Georgia';g.fillStyle=paper;g.fillText('MUSE',0,h*.22,w);break;
   case 'S08':
    fill('#b9d7d1',0,0,w,h);fill(paper,w*.72,0,w*.28,h);g.setLineDash([9,8]);line(ink,2,w*.72,0,w*.72,h);text('08',ink,m*.15,w*.76,h*.16);break;
   case 'S09':
    fill(paper,0,0,w,h);circle(accent,w*.64,h*.32,m*.34);g.globalCompositeOperation='multiply';
    for(let i=0;i<3;i++)shape('#598575',[[w*(i*.35-.4),h],[w*(i*.35+.1),h*(.25+.14*i)],[w*(i*.35+.65),h]]);
    F.texture(g,4,{ink,accent,seed:23});break;
   case 'S10':
    fill('#343a43',0,0,w,h);shape(accent,[[0,h*.6],[w,0],[w,h],[0,h]]);text('?',paper,m*.66,w*.04,h*.48);break;
   case 'S11':
    fill('#d1ded8',0,0,w,h);text('FIELD',ink,w*.32,.02*w,.27*w);line(ink,3,0,h*.6,w,h*.6);break;
   case 'S12':
    fill(paper,0,0,w,h);g.translate(w*.48,h*.49);g.rotate(-.17);fill('#bdbbb1',-w*.43,-h*.42,w*.86,h*.84);
    for(let i=0;i<18;i++)line(paper,3,-w*.39,-h*.37+i*h*.039,w*.39,-h*.37+i*h*.039);
    circle(accent,w*.14,-h*.14,m*.29);break;
   }
  }else if(layer==='front'){
   switch(id){
   case 'S01':line(accent,5,0,h*.8,w*.4,h*.8);break;
   case 'S02':fill(paper,0,h*.77,w*.47,h*.13);text('T–120',ink,Math.min(w*.12,h*.09),w*.04,h*.865);break;
   case 'S03':line(paper,2,w*.84,h*.12,w*.84,h*.84);break;
   case 'S04':text('Aa',accent,m*.24,w*.04,h*.91);break;
   case 'S05':g.translate(w*.42,h*.81);g.rotate(-.1);fill(accent,-w*.56,-m*.08,w*.74,m*.14);text('VOICE',paper,m*.12,-w*.4,m*.025);break;
   case 'S06':shape(paper,[[0,h*.73],[w*.64,h*.65],[w*.48,h*.88],[0,h*.95]]);text('GO!',ink,m*.16,w*.06,h*.86);break;
   case 'S07':g.strokeStyle=paper;g.lineWidth=3;g.strokeRect(face[0]-x-12,face[1]-y-12,face[2]+24,face[3]+24);text('01',paper,m*.19,w*.05,h*.91);break;
   case 'S08':for(let i=0;i<32;i++)fill(ink,0,h*.09+i*h*.018,w*.11,1+F.rand(i)*5);break;
   case 'S09':circle(accent,w*.19,h*.78,m*.09);break;
   case 'S10':fill(accent,0,h*.72,w*.6,m*.15);text('WHY',paper,m*.13,w*.04,h*.72+m*.125);break;
   case 'S11':fill(paper,0,h*.77,w*.47,m*.12);text('VOL. 11',ink,m*.075,w*.035,h*.77+m*.085);break;
   case 'S12':g.translate(w*.51,h*.72);g.rotate(.15);fill(paper,-w*.53,-m*.08,w*1.06,m*.16);circle(accent,0,0,m*.105);break;
   }
  }
 }));
};

if (globalThis.AtlasFX && globalThis.AtlasMotif) {
  globalThis.AtlasFX.motif = globalThis.AtlasMotif;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = globalThis.AtlasFX;
}
