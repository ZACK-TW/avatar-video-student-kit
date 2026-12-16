"""Seekable ZS_001 ink fields and editorial layouts. Coordinates use picture height units."""

from functools import lru_cache
from math import ceil
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont


# Origin, horizontal and vertical scale, final radius, edge treatment.
PLATES = {
    "fiber": (.49,.50,1.08,.91,.78,"fiber"),
    "cluster": (.46,.53,1.34,.91,.86,"cluster"),
    "low-fiber": (.43,.88,1.27,.86,.93,"fiber"),
    "vertical-pool": (.50,.50,.72,1.27,1.70,"pool"),
    "top-splash": (.43,-.12,1.28,1.15,1.00,"splash"),
    "right-flow": (1.08,.51,1.82,.85,1.62,"fold"),
    "low-plume": (.48,1.00,1.35,1.02,1.01,"fold"),
    "fold": (.50,.52,1.16,.91,1.12,"fold"),
    "drips": (.47,-.60,1.38,1.56,1.52,"drips"),
    "left-bank": (-.09,.39,1.13,1.09,1.95,"pool"),
    "cloud": (.50,.65,1.20,.95,1.21,"fold"),
    "white-well": (.53,.47,1.02,.96,.78,"reverse"),
    "black-veil": (.50,.47,1.36,1.06,1.15,"fold"),
    "white-left": (.37,.42,1.22,1.14,.91,"reverse"),
    "macro": (.94,1.03,1.22,1.08,.82,"macro"),
    "black": (.50,.50,1.,1.,1.,"solid"),
}
LAYOUTS = {"title","emblem","matrix","pairs","columns","table","bars"}
FONTS = Path(__file__).resolve().parents[1] / "assets/fonts"


def ease(t):
    t = min(1.,max(0.,t))
    return t*t*(3-2*t)


def validate(s):
    layout = s.get("layout","title")
    if layout not in LAYOUTS or s.get("plate","fiber") not in PLATES:
        raise ValueError("Unknown ZS_001 layout or plate")
    if s.get("ground","paper") not in {"paper","clean"} or s.get("join","cut") not in {"cut","wash","dip","overlap"}:
        raise ValueError("Unknown ZS_001 ground or join")
    if s.get("typeIn","focus") not in {"focus","fade","early"} or s.get("end","hold") not in {"hold","text-out","black-out"}:
        raise ValueError("Unknown ZS_001 typeIn or end")
    if type(s.get("seed",7)) is not int or not 0 <= s.get("seed",7) <= 2**32-1:
        raise ValueError("ZS_001 seed must be a nonnegative 32-bit integer")
    def words(xs):
        return isinstance(xs,list) and bool(xs) and all(isinstance(x,str) and x.strip() for x in xs)
    if "lines" in s and (layout!="title" or not words(s["lines"])):
        raise ValueError("lines is a nonempty list of display lines for a title")
    if layout in {"title","emblem","bars","table","columns","pairs"} and not (
            isinstance(s.get("title"),str) and s["title"].strip()):
        raise ValueError("Supply a nonempty ZS_001 title")
    if layout in {"pairs","matrix","columns","table"}:
        rows = s.get("rows")
        if not isinstance(rows,list) or not rows or not all(words(row) for row in rows):
            raise ValueError("ZS_001 rows must contain text cells")
        if layout in {"pairs","matrix"} and any(len(row)!=2 for row in rows):
            raise ValueError("Supply a label and a name for every pair")
        if layout=="matrix" and (type(s.get("cols",2)) is not int or s.get("cols",2)<1):
            raise ValueError("cols must be a positive integer")
        if layout in {"columns","table"} and len(set(map(len,rows)))!=1:
            raise ValueError("Supply a rectangular set of cells")
        if layout=="table" and (not words(s.get("headers")) or len(s["headers"])!=len(rows[0])):
            raise ValueError("Table headers must match row width")
    if layout=="bars":
        values = s.get("values")
        if not words(s.get("labels")) or not isinstance(values,list) or len(values)!=len(s["labels"]):
            raise ValueError("Supply one value per bar label")
        if any(type(v) not in (int,float) or not np.isfinite(v) or v<0 for v in values):
            raise ValueError("Bar values must be nonnegative and finite")


def noise(rng, size, cells):
    w,h = size
    field = rng.uniform(0,255,(cells,max(2,round(cells*w/h)))).astype("uint8")
    return np.asarray(Image.fromarray(field).resize(size,Image.Resampling.BICUBIC),dtype="float32")/127.5-1


@lru_cache(maxsize=4)
def field(size, name, seed, ground):
    # Limit material sampling cost; type and tabular rules render at output resolution.
    rng = np.random.default_rng(seed)
    w,h = size
    x,y = np.meshgrid((np.arange(w,dtype="float32")+.5)/w,(np.arange(h,dtype="float32")+.5)/h)
    cx,cy,sx,sy,radius,edge = PLATES[name]
    dx,dy = (x-cx)*w/h/sx,(y-cy)/sy
    r = np.hypot(dx,dy)
    theta = np.arctan2(dy,dx)
    broad, vein, pulp = (noise(rng,size,c) for c in (5,19,62))
    angle = theta + .09*broad
    lobes = .087*np.sin(5*angle+.7)+.051*np.sin(9*angle+r*.6)+.03*np.cos(16*angle+seed%13)
    grain = rng.normal(0,1.5,(h,w)).astype("float32")
    edge_stain = np.clip((np.hypot((x-.52)*1.55,(y-.49)*.98)-.31)*2,0,1)
    paper = np.clip(237+8*broad+2*pulp+grain-edge_stain*(24+25*vein+16*broad),140,249)
    if ground=="clean":
        paper = np.full_like(r,248)
    fine = (.032*np.sin(77*angle+2*vein)+.023*np.sin(163*angle+2*broad)
            +.014*np.sin(239*angle+3*pulp))*(1+.45*broad)
    distance = r/(1+lobes) + .027*vein
    if edge in {"fiber","cluster","macro"}:
        distance = r/(1+lobes+fine) + .029*vein + .012*pulp
    if edge=="cluster":
        for px,py,scale in [(.25,.40,.78),(.68,.31,.79),(.58,.82,.80)]:
            d = np.hypot((x-px)*w/h,(y-py))/scale+.045*vein
            distance = np.minimum(distance,d+.13)
    if edge=="drips":
        distance = y+.27*np.cos(x*15)+.14*np.sin(26*x+.6)+.055*vein
    if edge=="splash":
        for px,py in [(.35,.90),(.21,.81),(.71,.68),(.40,.96)]:
            d = np.hypot((x-px)*w/h,(y-py)*.68)
            distance = np.minimum(distance,.73+8*d+.03*vein)
    return distance, broad, vein, pulp, paper, radius, edge


def material(size,s,t):
    name = s.get("plate","fiber")
    if name=="black":
        return Image.new("L",size,5)
    scale = min(1,620/max(size))
    small = tuple(max(1,round(v*scale)) for v in size)
    dist,broad,vein,pulp,paper,radius,edge = field(small,name,s.get("seed",7),s.get("ground","paper"))
    # Initial deposit, fast capillary expansion, slower continuing drift.
    age = max(0,t-.055)
    growth = (1-np.exp(-6*age))*.82+.18*age
    front = radius*growth
    if edge=="macro":
        front = radius*(.89+.22*t)
    if edge=="drips":
        front = -.38+1.9*growth
    q = front-dist + .024*vein*np.sin(4*t) + .014*broad*np.sin(7*t)
    soft = .15 if edge in {"fiber","cluster","macro"} else .075
    coverage = np.clip(q/soft,0,1)
    coverage *= coverage*(3-2*coverage)
    rolled = np.exp(-((q-.07-.028*broad)/.073)**2)
    folds = np.clip(.5+.44*np.cos(27*dist+4*broad+2*vein-2.2*t),0,1)
    tone = 6 + rolled*(44+63*folds) + 5*np.maximum(0,broad)
    if edge in {"fold","reverse","macro"}:
        # Keep translucent folds visible behind the advancing rim.
        curtain = np.exp(-((q-.16)/.27)**2)*np.power(folds,2)*(.6+.4*vein)
        tone = tone+53*curtain
    if edge=="macro":
        paper = 37+12*broad+4*vein
    if edge=="reverse":
        tone,paper = 244-rolled*(50+68*folds)-49*curtain,8+14*np.maximum(0,broad)
    pixels = np.clip(paper*(1-coverage)+tone*coverage,0,255).astype("uint8")
    return Image.fromarray(pixels).resize(size,Image.Resampling.BILINEAR)


@lru_cache(maxsize=128)
def face(px,bold):
    return ImageFont.truetype(str(FONTS/("SourceHanSerifTC-SemiBold.otf" if bold else "SourceHanSerifTC-Regular.otf")),px)


@lru_cache(maxsize=512)
def stamp(text,px,max_width,bold):
    for size in range(px,2,-1):
        font = face(size,bold)
        box = font.getbbox(text)
        if box[2]-box[0] <= max_width:
            break
    else:
        raise ValueError(f"Text does not fit its ZS_001 cell: {text}")
    pad=4
    mask=Image.new("L",(max(1,box[2]-box[0])+2*pad,max(1,box[3]-box[1])+2*pad))
    ImageDraw.Draw(mask).text((pad-box[0],pad-box[1]),text,font=font,fill=255)
    return mask


def letter(im,text,x,y,width,height,align,onset,t,mode,color,bold=False):
    phase = ease((t-onset)/(.15 if mode=="focus" else .12))
    if not phase: return
    w,h = im.size
    mask = stamp(text,max(4,round(h*height)),max(2,round(w*width)),bold)
    if mode=="focus" and phase<1:
        mask=mask.filter(ImageFilter.GaussianBlur((1-phase)*min(3.5,h*.008)))
        # Narrow bands resolve at different times while glyph positions remain fixed.
        col = np.linspace(0,1,mask.width,dtype="float32")
        delay = .26*(.5+.5*np.sin(24*col+.8*np.sin(10*col)))
        reveal = np.clip((phase-delay)/(1-delay),0,1)
        mask = Image.fromarray((np.asarray(mask)*reveal).astype("uint8"))
    if phase<1:
        mask=mask.point(lambda v:round(v*phase))
    at = {"c":.5,"r":1,"l":0}[align]
    im.paste(color,(round(w*x-mask.width*at),round(h*y-mask.height/2)),mask)


def scene(size,s,t,captions=False):
    im = material(size,s,t)
    layout,mode = s.get("layout","title"),s.get("typeIn","focus")
    pale = s.get("plate") in {"white-well","white-left"}
    color = 27 if pale else 241
    region = .76 if captions else 1.
    onset = .10 if mode=="early" else .24
    def put(txt,x,y,width,height,on=0,align="c",bold=False):
        letter(im,txt,x,y*region,width,height*region,align,onset+on,t,mode,color,bold)
    if layout in {"title","emblem"}:
        x = .32 if s.get("plate")=="white-left" else .5
        if layout=="emblem":
            put("◇",.5,.42,.2,.12,bold=True)
        lines=s.get("lines",[s["title"]])
        pitch=min(.095,.56/len(lines))
        first=.55-(len(lines)-1)*pitch/2
        if s.get("kicker"): put(s["kicker"],x,first-.11,.58,.032)
        for i,line in enumerate(lines):
            put(line,x,first+i*pitch,.57 if x<.5 else .82,min(.073,pitch*.80),
                .05+.08*i/max(1,len(lines)-1),bold=True)
    elif layout=="matrix":
        items = s["rows"]
        cols = s.get("cols",2)
        lines = ceil(len(items)/cols)
        plate = s.get("plate","fiber")
        start, extent = .19,.68
        if plate=="low-fiber" and lines==1:
            start,extent = .73,.22
        elif plate=="top-splash":
            start,extent = .12,.50
        elif plate=="low-plume":
            start,extent = .54,.40
        if s.get("title"):
            put(s["title"],.5,.16,.84,.049)
            start = max(start,.25)
        pitch = min(extent/lines,.235)
        for i,(role,name) in enumerate(items):
            x = .08+.84*((i%cols+.5)/cols)
            y = start+pitch*(i//cols+.5)
            delay = .16*i/max(1,len(items)-1)
            put(role,x,y-.025,.78/cols,min(.030,pitch*.22),delay)
            put(name,x,y+.025,.79/cols,min(.046,pitch*.33),delay+.04,bold=True)
    elif layout in {"pairs","columns","table"}:
        rows = s["rows"]
        put(s["title"],.5,.19,.85,.054)
        head = layout=="table"
        content = [s["headers"],*rows] if head else rows
        cols = len(content[0])
        step = min(.59/len(content),.095)
        for i,row in enumerate(content):
            y = .31+(i+.5)*step
            delay = .08+.22*i/max(1,len(content)-1)
            for j,txt in enumerate(row):
                x = .10+.80*(j+.5)/cols
                width,align = .73/cols,"c"
                if layout=="pairs":
                    x,align = (.485,"r") if j==0 else (.515,"l")
                elif head:
                    x,align = (.11,"l") if j==0 else (.10+.80*(j+1)/cols-.01,"r")
                put(txt,x,y,width,min(.044,step*.59),delay+.025*j/max(1,cols-1),align,head and i==0)
        if head and t>=onset+.20:
            w,h=size
            y=round((.31+step)*h*region)
            ImageDraw.Draw(im).line((w*.10,y,w*.90,y),fill=color,width=max(1,round(h*.002)))
    elif layout=="bars":
        vals=s["values"]
        put(s["title"],.5,.19,.85,.054)
        w,h=size
        for i,(name,val) in enumerate(zip(s["labels"],vals)):
            step=.59/len(vals)
            y=.32+(i+.5)*step
            delay=.06+.18*i/max(1,len(vals)-1)
            put(name,.27,y,.22,min(.045,step*.5),delay,"r")
            length=.42*w*val/(max(vals) or 1)*ease((t-onset-delay)/.20)
            pos=y*h*region
            if length>=1:
                ImageDraw.Draw(im).rectangle((.30*w,pos,.30*w+length,pos+max(2,h*min(.018,step*.2))),fill=color)
            put(str(val)+s.get("unit",""),.90,y,.16,min(.044,step*.5),delay+.07,"r")
    if s.get("end")=="text-out" and t>.86:
        im = Image.blend(im,material(size,s,t),ease((t-.86)/.14))
    elif s.get("end")=="black-out" and t>.85:
        im = Image.blend(im,Image.new("L",size,0),ease((t-.85)/.15))
    return im


def draw(size,shots,index,frame,fps,captions):
    s=shots[index]
    age=frame-s["start"]
    span=s["limit"]-s["start"]
    t=age/max(1,span-1)
    im=scene(size,s,t,captions)
    join=s.get("join","cut")
    steps=min(round(fps*.34),max(0,(span-1)//3))
    if join!="cut" and steps and age<steps:
        previous=shots[index-1] if index else None
        continuous=previous and previous.get("kind")=="ZS_001" and previous["limit"]==s["start"]
        if continuous:
            old=scene(size,previous,1,captions)
            u=age/steps
            if join=="overlap":
                im=Image.blend(old,im,ease(u))
            else:
                bridge=Image.new("L",size,0) if join=="dip" else material(size,{"plate":"fiber","seed":s.get("seed",7)},0)
                im=Image.blend(old,bridge,ease(u*2)) if u<.5 else Image.blend(bridge,im,ease(2*u-1))
    return im.convert("RGB")
