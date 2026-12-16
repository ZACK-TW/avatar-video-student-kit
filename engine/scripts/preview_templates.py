"""Build a self-contained, offline visual catalogue from the production compositor."""

import argparse
import base64
import html
import io
from pathlib import Path

from PIL import Image, ImageDraw
from diagram_templates import draw_diagram

from motion_templates import PRESETS, draw_cards, draw_template, phase, title_tiles, type_picture
from render_cues import face


def landscape(size):
    w,h=size
    im=Image.new("RGBA",size,"#bedbd5")
    d=ImageDraw.Draw(im)
    d.ellipse((w*.69,h*.09,w*.83,h*.39),fill="#edaa62")
    for points,color in [
        ([(0,.74),(.23,.28),(.45,.72),(.67,.35),(1,.76),(1,1),(0,1)],"#648c83"),
        ([(0,.83),(.21,.68),(.46,.83),(.76,.51),(1,.79),(1,1),(0,1)],"#2c5a58")]:
        d.polygon([(int(x*w),int(y*h)) for x,y in points],fill=color)
    d.polygon([(0,h*.87),(w*.4,h*.78),(w*.63,h*.83),(w,h*.8),(w,h),(0,h)],fill="#9cc4bc")
    return im


def focus_plates(size):
    distant = landscape(size)
    w,h = size
    middle = Image.new("RGBA",size)
    front = Image.new("RGBA",size)
    for x,y in [(.21,.55),(.36,.66),(.5,.58)]:
        ImageDraw.Draw(middle).polygon([(w*x,h*(y-.24)),(w*(x-.075),h*y),
                                        (w*(x+.075),h*y)],fill="#255c52")
    brush = ImageDraw.Draw(front)
    for i in range(9):
        x = round(w*(.62+.033*i))
        brush.line((x,h,x+5,h*(.61+(i%3)*.08)),fill="#302f25",width=max(2,w//90))
    return [distant,middle,front]


def catalogue():
    size=(240,114)
    frames=[0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,30,32,34,36]
    text=title_tiles([["山","光","入","海"]],size,face,"#f3e9cc")
    picture=[(landscape(size),0,0)]
    cards_source=[]
    for color,character in [("#826746","岸"),("#466583","潮"),("#885749","山"),("#48736c","海")]:
        card=Image.new("RGBA",(82,94),color)
        ImageDraw.Draw(card).text((41,47),character,font=face(32),anchor="mm",fill="#fff5d9")
        cards_source.append(card)
    cards=[]
    depth_scene = focus_plates(size)
    diagrams = {
        "rank-bars":{"series":[{"label":"甲","start":60,"end":40,"color":"#edaa62"},
                               {"label":"乙","start":45,"end":55,"color":"#8ccebb"}]},
        "queue-depth":{"steps":[{"add":["A","B","C"]},{"take":1,"add":["D"]},{"take":1}]},
        "contact-switch":{"hold":.25},
    }
    for key,preset in PRESETS.items():
        strip=Image.new("RGB",(size[0]*len(frames),size[1]))
        for i,f in enumerate(frames):
            layer=Image.new("RGBA",size)
            tiles=text if preset["target"]=="title" else picture
            amount, leaving=phase(f,0,37,18,9)
            if preset["target"]=="diagram":
                draw_diagram(layer,key,diagrams[key],amount,"#f3e9cc","#edaa62",face)
            elif preset["target"]=="gallery":
                sources = depth_scene if key=="depth-focus" else cards_source
                if key=="line-handoff":
                    sources = [picture[0][0],landscape(size).transpose(Image.Transpose.FLIP_LEFT_RIGHT)]
                draw_cards(layer,sources,key,amount)
            elif preset.get("op")=="type-picture":
                type_picture(layer,picture[0][0],["山","光","入","海"],amount)
            else:
                draw_template(layer,tiles,preset,amount,leaving)
            tile=Image.new("RGB",size,"#173332")
            tile.paste(layer,(0,0),layer.getchannel("A"))
            strip.paste(tile,(i*size[0],0))
        buffer=io.BytesIO()
        strip.save(buffer,"WEBP",quality=88,method=4)
        data=base64.b64encode(buffer.getvalue()).decode("ascii")
        cards.append(f'<article data-kind="{preset["target"]}"><div class="preview" role="img" '
                     f'aria-label="{html.escape(preset["name"])}" style="background-image:url(data:image/webp;base64,{data})"></div>'
                     f'<h2>{html.escape(preset["name"])}</h2><code>{key}</code></article>')
    return PAGE.replace("{{cards}}","".join(cards)).replace("{{count}}",str(len(cards)))


PAGE="""<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>動效模板預覽</title><style>
*{box-sizing:border-box}body{margin:0;background:#f6f4ed;color:#182b2b;font:16px system-ui,sans-serif}
main{max-width:1250px;margin:auto;padding:24px}h1{font-size:2em;margin:0}h2{font-size:1.1em;margin:8px 0 0}
.controls{position:sticky;top:0;background:#f6f4ed;padding:12px 0;display:flex;align-items:center;flex-wrap:wrap;gap:12px;z-index:1}
button,select,input{font:inherit}input{width:min(300px,50vw)}output{min-width:8em}
section{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:20px}article{min-width:0}
.preview{width:100%;aspect-ratio:240/114;background-size:1900% 100%;background-position:var(--position,50%) 0;border-radius:5px}code{font-size:.87em}
</style><main><h1>動效模板預覽</h1><p>共 {{count}} 款。拖動幀號比較進場、定稿與退場；選定後將卡片上的 ID 填入場景表的 effect。</p>
<div class="controls"><select id="kind" aria-label="素材"><option value="">全部素材</option><option value="title">文字</option><option value="photo">圖片</option><option value="gallery">多圖卡</option><option value="diagram">圖解與機構</option></select>
<button id="play">播放</button><input type="range" min="0" max="18" value="4" id="seek" aria-label="取樣幀"><output id="label"></output></div>
<section>{{cards}}</section></main><script>
const seek=document.querySelector('#seek'), play=document.querySelector('#play');let timer;
function show(){const n=Number(seek.value);document.documentElement.style.setProperty('--position',(n/18*100)+'%');
document.querySelector('#label').textContent='f'+(n*2)+' · '+(n<9?'進場':n<14?'定稿':'退場')}
function stop(){clearInterval(timer);timer=undefined;play.textContent='播放'}
seek.oninput=()=>{stop();show()};play.onclick=()=>{if(timer){stop();return}seek.value=0;show();play.textContent='暫停';
timer=setInterval(()=>{const n=Number(seek.value);if(n===18){stop();return}seek.value=n+1;show()},125)};
document.querySelector('#kind').onchange=e=>document.querySelectorAll('article').forEach(el=>el.hidden=!!e.target.value&&el.dataset.kind!==e.target.value);show()
</script></html>"""


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    with args.output.open("x",encoding="utf-8") as output:
        output.write(catalogue())
