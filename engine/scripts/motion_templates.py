"""Sample an authored motion template on a text layout or a registered image plate."""

import json
import math
from pathlib import Path

from functools import lru_cache

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps


PRESETS = json.loads((Path(__file__).resolve().parents[1] / "assets" / "motion-templates.json")
                     .read_text(encoding="utf-8"))


@lru_cache(maxsize=64)
def marking_font(size):
    path = Path(__file__).resolve().parents[1] / "assets/fonts/TaipeiSansTCBeta-Bold.ttf"
    return ImageFont.truetype(str(path), size)


def type_picture(canvas, plate, phrase, amount):
    """Move glyphs from a source line into picture cells, keeping the type as the final image."""
    if not phrase or not all(isinstance(s,str) and s for s in phrase):
        raise ValueError("supply nonempty glyphs in the lettering list")
    w,h=canvas.size
    cols=32
    cell=w/cols
    rows=max(1,round(h/cell))
    thumb=plate.convert("RGB").resize((cols,rows),Image.Resampling.BOX)
    font=marking_font(max(5,round(cell)))
    draw=ImageDraw.Draw(canvas)
    for row in range(rows):
        for col in range(cols):
            i=row*cols+col
            token=i%len(phrase)
            offset=(rows-1-row)/max(1,rows-1)*.47 + (i*13%37)/37*.07
            u=clamp((amount-offset)/.46)
            if u==0 and i>=len(phrase):
                continue
            u=u*u*(3-2*u)
            x0=w*.5+(token-(len(phrase)-1)/2)*cell
            x=x0+((col+.5)*cell-x0)*u
            y=h*.5+((row+.5)*h/rows-h*.5)*u-math.sin(u*math.pi)*cell*(1+i%3)
            color=thumb.getpixel((col,row))
            ink=tuple(round(239+(c-239)*u) for c in color)
            draw.text((round(x),round(y)),phrase[token],font=font,anchor="mm",fill=ink)


def clamp(value):
    return min(1, max(0, value))


def phase(frame, start, limit, enter, leave):
    length = limit-start
    if min(enter, leave) < 0 or enter+leave > length-1:
        raise ValueError("Reserve at least one reading frame between entry and exit.")
    if enter and frame < start+enter:
        return (frame-start)/enter, False
    if leave and frame >= limit-leave:
        return (limit-1-frame)/leave, True
    return 1, False


def title_tiles(rows, size, font_at, ink):
    """Shape each entire line once. Named runs define cuts in that fixed raster."""
    w,h = size
    if not rows or any(not row or not all(isinstance(s,str) and s for s in row) for row in rows):
        raise ValueError("Use nonempty rows of text runs.")
    for points in range(min(round(w*.18), round(h*.65)), 9, -1):
        font = font_at(points)
        lines = ["".join(row) for row in rows]
        bounds = [font.getbbox(line, anchor="ls") for line in lines]
        leading = round(points*1.30)
        top = min(i*leading+box[1] for i,box in enumerate(bounds))
        bottom = max(i*leading+box[3] for i,box in enumerate(bounds))
        if bottom-top <= h and all(box[2]-min(0,box[0]) <= w for box in bounds):
            break
    else:
        raise ValueError("Text will not fit. Change the line breaks.")
    tiles = []
    for i,(runs,line,box) in enumerate(zip(rows,lines,bounds)):
        left = min(0,box[0])
        baseline = round((h-(bottom-top))/2)-top+i*leading
        plate = Image.new("RGBA",(max(1,box[2]-left),max(1,box[3]-box[1])))
        ImageDraw.Draw(plate).text((-left,-box[1]),line,anchor="ls",font=font,fill=ink)
        edges = [0]
        prefix = ""
        for run in runs[:-1]:
            prefix += run
            edges.append(min(plate.width,max(edges[-1],round(font.getlength(prefix))-left)))
        for x,end in zip(edges,edges[1:]+[plate.width]):
            if end > x:
                tiles.append((plate.crop((x,0,end,plate.height)),x,baseline+box[1]))
    return tiles


def reveal_mask(op, size, p):
    w,h = size
    mask = Image.new("L",size)
    d = ImageDraw.Draw(mask)
    if op in ("iris","clock"):
        r = math.ceil(math.hypot(w,h)/2)
        r = r*p if op == "iris" else r
        box = (w/2-r,h/2-r,w/2+r,h/2+r)
        if op == "iris":
            d.ellipse(box,fill=255)
        else:
            d.pieslice(box,-90,-90+360*p,fill=255)
    elif op == "diagonal":
        edge = (w+h)*p
        d.polygon([(0,0),(edge,0),(0,edge)],fill=255)
    elif op == "vertical":
        d.rectangle((0,0,w,round(h*p)),fill=255)
    elif op in ("blinds","brush"):
        for i in range(8):
            y,limit = round(h*i/8),round(h*(i+1)/8)
            if op == "blinds":
                d.rectangle((0,y,w,y+(limit-y)*p),fill=255)
            else:
                reach = w*clamp(p*4-i*3/7)
                if reach:
                    x = 0 if i%2==0 else w-reach
                    d.rounded_rectangle((x,y,x+reach,limit+1),radius=min(reach/2,(limit-y)/2),fill=255)
    elif op in ("tiles","dots"):
        cols, rows = (8,5) if op=="tiles" else (22,14)
        for j in range(rows):
            for i in range(cols):
                x,y = (i+.5)*w/cols,(j+.5)*h/rows
                if op == "dots":
                    r = math.hypot(w/cols,h/rows)*p/2
                    d.ellipse((x-r,y-r,x+r,y+r),fill=255)
                else:
                    u = clamp(2*p-(i+j)/(cols+rows-2))
                    if u:
                        d.rectangle((x-w/cols*u/2,y-h/rows*u/2,x+w/cols*u/2,y+h/rows*u/2),fill=255)
    else:
        d.rectangle((0,0,w*p,h),fill=255)
    return mask


def surface(tile, op, p):
    """All plates share source coordinates; masks and registration never move the crop."""
    if p>=1 and op!="push":
        return tile
    w,h = tile.size
    if op in ("push","pull"):
        z = 1+.16*(p if op=="push" else 1-p)
        crop = ((w-w/z)/2,(h-h/z)/2,(w+w/z)/2,(h+h/z)/2)
        return tile.resize((w,h),Image.Resampling.BICUBIC,box=crop)
    if op == "rack":
        return tile.filter(ImageFilter.GaussianBlur((1-p)*min(w,h)*.055))
    if op == "mosaic":
        block=max(1,round((1-p)**2*min(w,h)/9))
        return tile.resize((max(1,w//block),max(1,h//block)),Image.Resampling.BOX).resize(tile.size,Image.Resampling.NEAREST)
    if op == "negative":
        inv = ImageOps.invert(tile.convert("RGB")).convert("RGBA")
        return Image.composite(tile,inv,reveal_mask("diagonal",tile.size,p))
    if op == "register":
        shift=round((1-p)*min(w,h)*.18)
        channels=list(tile.split())
        for i,dx in ((0,-shift),(2,shift)):
            # Use transparent edges, never wrap pixels from the opposite side.
            band=Image.new("L",tile.size)
            band.paste(channels[i],(dx,0))
            channels[i]=band
        return Image.merge("RGBA",channels)
    if op in ("slices","glass"):
        out=Image.new("RGBA",tile.size)
        cols,rows=(1,7) if op=="slices" else (4,3)
        for j in range(rows):
            for i in range(cols):
                x,y,end,bottom=round(w*i/cols),round(h*j/rows),round(w*(i+1)/cols),round(h*(j+1)/rows)
                if x == end or y == bottom:
                    continue
                sign=1 if (i+j)%2 else -1
                if op=="glass":
                    # Pan a slightly enlarged photograph behind each stationary aperture.
                    zoom = 1 + .18*(1-p)
                    pw, ph = end-x, bottom-y
                    sw, sh = pw/zoom, ph/zoom
                    sx = min(w-sw, max(0, x+(pw-sw)/2 + sign*w*.07*(1-p)))
                    sy = min(h-sh, max(0, y+(ph-sh)/2 - sign*h*.04*(1-p)))
                    piece = tile.resize((pw,ph), Image.Resampling.BICUBIC,
                                        box=(sx,sy,min(w,sx+sw),min(h,sy+sh)))
                    out.paste(piece,(x,y))
                else:
                    dx=round((1-p)*sign*w*.24)
                    out.paste(tile.crop((x,y,end,bottom)),(x+dx,y))
        return out
    if op == "outline":
        alpha=tile.getchannel("A")
        inner=alpha.filter(ImageFilter.MinFilter(3))
        rim=ImageChops.subtract(alpha,inner)
        out=tile.copy()
        frontier=Image.new("L",tile.size)
        ImageDraw.Draw(frontier).rectangle((0,round(h*(1-p)),w,h),fill=255)
        out.putalpha(ImageChops.lighter(rim,ImageChops.multiply(frontier,alpha)))
        return out
    if op == "rise-mask":
        out=Image.new("RGBA",tile.size)
        out.paste(tile,(0,round((1-p)*h)))
        return out
    out=tile.copy()
    out.putalpha(ImageChops.multiply(tile.getchannel("A"),reveal_mask(op,tile.size,p)))
    return out


def depth_focus(canvas, cards, t):
    """Focus travels from the back plate to the middle plane and foreground."""
    if len(cards) != 3 or len({card.size for card in cards}) != 1:
        raise ValueError("depth-focus requires three registered images of identical dimensions")
    focus = t*t*(3-2*t)
    for i, card in enumerate(cards):
        plate = ImageOps.fit(card, canvas.size, method=Image.Resampling.LANCZOS)
        blur = max(0, abs(i/2-focus)-.07)*min(canvas.size)*.048
        if blur:
            plate = plate.convert("RGBa").filter(ImageFilter.GaussianBlur(blur)).convert("RGBA")
        canvas.alpha_composite(plate)


def line_handoff(canvas, cards, t, ink):
    """Track the tip across two cards, then follow the perimeter of the new card."""
    if len(cards) != 2:
        raise ValueError("line-handoff requires exactly two images")
    w, h = canvas.size
    left, right = round(.12*w), round(.88*w)
    top, base = round(.13*h), round(.86*h)
    frame_size = (right-left, base-top)
    travel = clamp((t-.20)/.35)
    camera = round(w*travel)
    first = ImageOps.fit(cards[0], frame_size, method=Image.Resampling.LANCZOS)
    canvas.alpha_composite(first, (left-camera,top))
    path = ImageDraw.Draw(canvas)
    stroke = max(2, round(min(w,h)*.015))
    tip = left + round((right-left)*clamp(t/.20)) + camera
    path.line((left-camera,base,tip-camera,base), fill=ink, width=stroke)
    if t <= .55:
        return
    corners = [(right,base),(right,top),(left,top),(left,base),(right,base)]
    edge_budget = 2*sum(frame_size)*clamp((t-.55)/.30)
    for (x,y),(nx,ny) in zip(corners,corners[1:]):
        length = abs(nx-x)+abs(ny-y)
        advance = min(1,edge_budget/length)
        path.line((x,y,round(x+(nx-x)*advance),round(y+(ny-y)*advance)), fill=ink, width=stroke)
        edge_budget -= length
        if edge_budget <= 0:
            break
    if t > .85:
        inset = stroke
        inner = (frame_size[0]-2*inset,frame_size[1]-2*inset)
        new = ImageOps.fit(cards[1], inner, method=Image.Resampling.LANCZOS)
        new.putalpha(new.getchannel("A").point(lambda a: round(a*clamp((t-.85)/.15))))
        canvas.alpha_composite(new, (left+inset,top+inset))


def draw_cards(canvas, cards, effect, t, ink="#e7bd77"):
    """Arrange independently replaceable cards. Depth controls scale and paint order."""
    if effect == "depth-focus":
        return depth_focus(canvas, cards, t)
    if effect == "line-handoff":
        return line_handoff(canvas, cards, t, ink)
    w,h=canvas.size
    n=len(cards)
    layout=[]
    for i,card in enumerate(cards):
        rel=i/(n-1) if n>1 else .5
        x,y,z,scale,angle=.5,.5,i,.65,0
        if effect=="orbit-cards":
            theta=2*math.pi*(t+(i/n))
            z=math.cos(theta)
            x,y=.5+.34*math.sin(theta),.5+.11*z
            scale=.38+.23*(1+z)
        elif effect=="fan-cards":
            x=.5+(rel-.5)*.68*t
            y=.5+abs(rel-.5)*.17*t
            angle=(.5-rel)*42*t
            scale=.65
        elif effect=="strip-cards":
            distance=i-(n-1)*t
            x=.5+distance*.43
            z=-abs(distance)
            scale=.78-.3*min(1,abs(distance))
        elif effect=="deal-cards":
            u=clamp(t*n-i)
            if u==0:
                continue
            x=.48+rel*.06+(1-u)*.58
            y=.51-rel*.08-(1-u)*.34
            angle=(rel-.5)*13+(1-u)*32
        elif effect=="wall-focus":
            cols=math.ceil(math.sqrt(n))
            rows=math.ceil(n/cols)
            gx,gy=(i%cols+.5)/cols,(i//cols+.5)/rows
            last_x,last_y=((n-1)%cols+.5)/cols,((n-1)//cols+.5)/rows
            magnify=1+(max(cols,rows)-1)*t
            x=.5+(gx-(.5+(last_x-.5)*t))*magnify
            y=.5+(gy-(.5+(last_y-.5)*t))*magnify
            scale=.89/max(rows,cols)*magnify
        layout.append((z,i,card,x,y,scale,angle))
    for _,_,card,x,y,scale,angle in sorted(layout,key=lambda state:state[:2]):
        k=min(w*.72/card.width,h*.88/card.height)*scale
        tile=card.resize((max(1,round(card.width*k)),max(1,round(card.height*k))),Image.Resampling.LANCZOS)
        if angle:
            tile=tile.rotate(angle,Image.Resampling.BICUBIC,expand=True)
        canvas.alpha_composite(tile,(round(w*x-tile.width/2),round(h*y-tile.height/2)))


def flip_cell(old, new, p):
    """Sample the two faces of one hinged cell, including their transparent pixels."""
    if p <= 0:
        return old
    if p >= 1:
        return new
    w,h = old.size
    seam = h//2
    out = old.copy()
    out.paste(new.crop((0,0,w,seam)), (0,0))
    upper = p < .5
    face = old.crop((0,0,w,seam)) if upper else new.crop((0,seam,w,h))
    height = round(face.height*abs(math.cos(math.pi*p)))
    if height:
        out.paste(face.resize((w,height),Image.Resampling.BICUBIC),
                  (0,seam-height if upper else seam))
    return out


def placeholder(tile, slot):
    w,h = tile.size
    marks = "0123456789<>?+"
    glyph = Image.new("RGBA",tile.size)
    ImageDraw.Draw(glyph).text((w/2,h/2), marks[slot % len(marks)],anchor="mm",
                               font=marking_font(max(10,h)), fill="#E1AE64")
    return glyph


def relief_type(canvas, tile, x, y, amount, side_color):
    depth = round(min(canvas.size)*.045*amount)
    shadow = Image.new("RGBA",tile.size,side_color)
    shadow.putalpha(tile.getchannel("A"))
    for offset in range(depth,0,-1):
        canvas.alpha_composite(shadow,(x+offset,y+offset))
    canvas.alpha_composite(tile,(x,y))


def ripple_type(canvas, tile, x, y, amount):
    """Warp the baseline in canvas space so adjacent word slots share a wave."""
    w,h = canvas.size
    amplitude = min(h*.13, tile.height*.28)*(1-amount)
    stride = max(1,w//240)
    for left in range(0,tile.width,stride):
        theta = 2*math.pi*(1.6*(x+left)/w - amount)
        dy = round(amplitude*math.sin(theta))
        strip = tile.crop((left,0,min(tile.width,left+stride),tile.height))
        canvas.alpha_composite(strip,(x+left,y+dy))


def draw_template(canvas, tiles, preset, amount, leaving, accent="#ac7655"):
    if preset.get("op")=="relief":
        face = Image.new("RGBA",canvas.size)
        for tile,x,y in tiles:
            face.alpha_composite(tile,(x,y))
        relief_type(canvas,face,0,0,amount,accent)
        return
    n=len(tiles)
    order=list(range(n))
    mode=preset.get("order")
    if mode=="shuffle":
        import random
        random.Random(2917).shuffle(order)
    for i,(tile,x,y) in enumerate(tiles):
        rank=i/max(1,n-1)
        if mode in ("center","edges"):
            distance=abs(i-(n-1)/2)
            norm=int(distance)/max(1,(n-1)//2)
            rank=norm if mode=="center" else 1-norm
        elif mode=="shuffle":
            rank=order[i]/max(1,n-1)
        elif mode=="reverse":
            rank=1-rank
        delay=preset.get("stagger",0) if n>1 else 0
        p=clamp((amount-delay*rank)/(1-delay))
        op=preset.get("op")
        if op=="ripple":
            ripple_type(canvas,tile,x,y,p)
            continue
        if op=="decode" and p<1:
            glyph = placeholder(tile,i*7+int(p*15)) if p<.72 else tile
            canvas.alpha_composite(glyph,(x,y))
            continue
        if op=="flap" and p<1:
            step = int(2*p)
            old = placeholder(tile,i*7+step)
            new = tile if step==1 else placeholder(tile,i*7+1)
            canvas.alpha_composite(flip_cell(old,new,2*p-step),(x,y))
            continue
        if p==0 and op not in ("negative","pull","push","rack","mosaic","outline","glass","register","slices"):
            continue
        u=p*p*(3-2*p)
        remain=1-u
        w,h=tile.size
        if op=="type":
            if p>.48:
                canvas.alpha_composite(tile,(x,y))
            elif p>0:
                ink=tile.convert("RGB").resize((1,1),Image.Resampling.BOX).getpixel((0,0))
                ImageDraw.Draw(canvas).rectangle((x,y,x+max(1,w//18),y+h-1),fill=(*ink,255))
            continue
        if op=="echo":
            for lag in (3,2,1):
                ghost=tile.copy()
                ghost.putalpha(tile.getchannel("A").point(lambda a:round(a*.25*remain)))
                canvas.alpha_composite(ghost,(x,y+round(lag*h*.16*remain)))
        elif op in ("flap","decode"):
            canvas.alpha_composite(tile,(x,y))
            continue
        elif op:
            canvas.alpha_composite(surface(tile,op,u),(x,y))
            continue
        move=preset.get("move")
        dx=w*preset.get("exitX" if leaving and "exitX" in preset else "x",0)*remain
        dy=h*preset.get("exitY" if leaving and "exitY" in preset else "y",0)*remain
        scale=1+(preset.get("scale",1)-1)*remain
        angle=preset.get("turn",0)*remain
        if move=="spring":
            scale+=.18*math.sin(2*math.pi*p)*math.sin(math.pi*p)
        elif move=="impact":
            dy+=h*.22*math.sin(3*math.pi*p)*remain
        elif move=="wave":
            dy+=h*.65*math.sin(i*1.1+p*math.pi*2)*remain
        elif move=="pour":
            dy-=h*((i*7)%5)/5*remain
            angle*=(-1)**i
        elif move in ("spiral","scatter"):
            theta=i*2.4 + (remain*math.pi*2 if move=="spiral" else 0)
            dx+=canvas.width*.18*math.cos(theta)*remain
            dy+=canvas.height*.25*math.sin(theta)*remain
        sx=scale*(1+(preset.get("stretch",1)-1)*remain)
        sy=scale*(1+(preset.get("squash",1)-1)*remain)
        out=tile if sx==sy==1 else tile.resize((max(1,round(w*sx)),max(1,round(h*sy))),Image.Resampling.BICUBIC)
        if angle:
            out=out.rotate(angle,Image.Resampling.BICUBIC,expand=True)
        if preset.get("blur") and remain:
            out=out.filter(ImageFilter.GaussianBlur(h*preset["blur"]*remain))
        if u<1:
            out=out.copy()
            out.putalpha(out.getchannel("A").point(lambda a:round(a*u)))
        canvas.alpha_composite(out,(round(x+dx+(w-out.width)/2),round(y+dy+(h-out.height)/2)))
