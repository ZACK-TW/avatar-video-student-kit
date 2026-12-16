"""Draw cue-driven data diagrams in scene coordinates."""

from math import ceil, floor, isfinite, sin, tau
from PIL import ImageColor, ImageDraw


def validate_diagram(effect, data):
    if not isinstance(data, dict):
        raise ValueError("Supply a data object for the diagram")
    if effect == "rank-bars":
        series = data.get("series")
        if not isinstance(series,list) or not 2 <= len(series) <= 6:
            raise ValueError("rank-bars uses two to six series")
        for row in series:
            if not isinstance(row,dict) or not isinstance(row.get("label"),str) or not row["label"].strip():
                raise ValueError("Each series needs a label")
            for key in ("start","end"):
                v = row.get(key)
                if type(v) not in (int,float) or not isfinite(v) or v < 0:
                    raise ValueError("Supply nonnegative finite start and end values")
            ImageColor.getrgb(row["color"])
    elif effect == "queue-depth":
        steps = data.get("steps")
        if not isinstance(steps,list) or not steps:
            raise ValueError("Supply at least one queue step")
        queue_states(steps)
    elif effect == "contact-switch":
        hold = data.get("hold",.25)
        if type(hold) not in (int,float) or not 0 <= hold < 1:
            raise ValueError("hold must be a fraction from zero up to but excluding one")
    elif effect == "paved-road":
        if not isinstance(data.get("mainLabel"), str) or not isinstance(data.get("bypassLabel"), str):
            raise ValueError("paved-road requires mainLabel and bypassLabel strings")
    elif effect == "iso-exploded":
        parts = data.get("parts")
        if not isinstance(parts, list) or not 2 <= len(parts) <= 6:
            raise ValueError("iso-exploded requires 2 to 6 part labels")
    else:
        raise ValueError(f"Unknown diagram effect: {effect}")


def queue_states(steps):
    states = [[]]
    seen = set()
    for step in steps:
        if not isinstance(step,dict):
            raise ValueError("Each queue step needs an event object")
        add, take = step.get("add",[]), step.get("take",0)
        if type(take) is not int or not 0 <= take <= len(states[-1]):
            raise ValueError("take must refer to items already waiting")
        if not isinstance(add,list) or any(not isinstance(s,str) or not s.strip() for s in add):
            raise ValueError("Queue IDs must be nonempty text")
        if len(set(add)) != len(add) or seen.intersection(add):
            raise ValueError("Each arriving item needs its own ID")
        seen.update(add)
        states.append(states[-1][take:]+add)
    return states


def rank_positions(series,t):
    values = [r["start"] + (r["end"]-r["start"])*t for r in series]
    indices = sorted(range(len(series)),key=lambda i: (-values[i],i))
    return {i: rank for rank,i in enumerate(indices)}


def draw_ranking(d,size,series,t,ink,font_at):
    w,h = size
    rows = len(series)
    pitch = h/(rows+1)
    top = max(1, max(max(r["start"],r["end"]) for r in series))
    font = fit_label(font_at,[r["label"] for r in series],w*.25,min(w*.06,pitch*.4))
    values = [r["start"]+(r["end"]-r["start"])*t for r in series]
    labels = ["9.999"] + [f"{row[key]:.4g}" for row in series for key in ("start","end")]
    if any(0 < row[key] < .001 for row in series for key in ("start","end")) or top >= 10000:
        labels.append("9.999e+308")
    value_font = fit_label(font_at,labels,w*.18,min(w*.055,pitch*.36))
    intervals = 16
    lo = rank_positions(series,floor(t*intervals)/intervals)
    hi = rank_positions(series,ceil(t*intervals)/intervals)
    blend = t*intervals-floor(t*intervals)
    for i,row in enumerate(series):
        y = pitch*(1+lo[i]+(hi[i]-lo[i])*blend)
        x = round(.29*w)
        length = round(w*.46*values[i]/top)
        if length:
            d.rectangle((x,y-pitch*.14,x+length-1,y+pitch*.14),fill=row["color"])
        d.text((x-w*.025,y),row["label"],anchor="rm",font=font,fill=ink)
        d.text((x+length+w*.02,y),f"{values[i]:.4g}",anchor="lm",font=value_font,fill=ink)


def fit_label(font_at,labels,width,limit):
    for points in range(max(1,round(limit)),0,-1):
        font = font_at(points)
        if all(font.getlength(label) <= width for label in labels):
            return font
    raise ValueError("Label exceeds the available space. Shorten the wording.")


def draw_queue(d,size,steps,t,ink,accent,font_at):
    w,h = size
    states = queue_states(steps)
    step = min(len(steps)-1,int(t*len(steps)))
    previous,current = states[step:step+2]
    u = min(1,t*len(steps)-step)
    u = u*u*(3-2*u)
    capacity = max(1,max(map(len,states)))
    pitch = w*.86/capacity
    y = h*.60
    d.line((w*.05,y+h*.13,w*.95,y+h*.13),fill=ink,width=max(1,round(h*.01)))
    depth = len(previous) if u < 1 else len(current)
    d.text((w*.07,h*.22),f"等候  {depth}",font=font_at(max(8,round(min(w,h)*.13))),anchor="lm",fill=ink)
    labels = list(dict.fromkeys(previous+current))
    font = fit_label(font_at,labels,pitch*.72,min(pitch*.36,h*.13))
    for token in labels:
        a = previous.index(token) if token in previous else capacity+1+current.index(token)
        b = current.index(token) if token in current else previous.index(token)-len(previous)-1
        x = w*.07+(a+(b-a)*u+.5)*pitch
        d.rounded_rectangle((x-.44*pitch,y-h*.11,x+.44*pitch,y+h*.11),
                            radius=max(1,round(min(pitch,h)*.04)),outline=accent,width=max(1,round(h*.015)))
        d.text((x,y),token,font=font,anchor="mm",fill=ink)


def draw_switch(d,size,t,hold,ink,accent):
    w,h = size
    flight = (1-hold)/2
    travel = min(1,t/flight,(1-t)/flight)
    travel = max(0,travel)
    at_contact = flight <= t <= 1-flight
    bridge = h*(.54+.20*travel)
    cap = bridge-.32*h
    stroke = max(1,round(min(w,h)*.022))
    for x in (w*.23,w*.50):
        d.line((x,.74*h,x,.89*h),fill=ink,width=stroke)
    d.line((w*.23,.89*h,w*.15,.89*h,w*.15,.12*h,w*.83,.12*h,w*.83,.37*h),fill=ink,width=stroke)
    d.line((w*.50,.89*h,w*.83,.89*h,w*.83,.63*h),fill=ink,width=stroke)
    r = .13*min(w,h)
    cy = h*.5
    d.line((w*.83,.37*h,w*.83,cy-r),fill=ink,width=stroke)
    d.line((w*.83,cy+r,w*.83,.63*h),fill=ink,width=stroke)
    d.ellipse((w*.83-r,cy-r,w*.83+r,cy+r),outline=ink,fill=accent if at_contact else None,width=stroke)
    d.line((w*.365,cap,w*.365,bridge),fill=ink,width=stroke)
    d.line((w*.23,bridge,w*.50,bridge),fill=accent,width=stroke)
    d.line((w*.26,cap,w*.47,cap),fill=ink,width=stroke*2)
    fixed = .69*h
    d.line((w*.30,fixed,w*.43,fixed),fill=ink,width=stroke)
    coil = [(w*(.365+.055*sin(tau*5*i/80)),cap+(fixed-cap)*i/80) for i in range(81)]
    d.line(coil,fill=ink,width=max(1,stroke//2))


def draw_paved_road(d, size, data, t, ink, accent, font_at):
    """主路／失敗旁路分流圖（補完 diagram-design 缺口）。"""
    w, h = size
    u = t * t * (3 - 2 * t)
    stroke = max(2, round(min(w, h) * 0.014))
    y_main, y_byp = h * 0.36, h * 0.72
    x0, x_split, x_end = w * 0.08, w * 0.38, w * 0.88
    # 主路（暢通）與旁路（攔截）骨架
    d.line((x0, y_main, x_end, y_main), fill=accent, width=stroke * 2)
    d.line((x_split, y_main, x_split + w * 0.08, y_byp, x_end - w * 0.14, y_byp), fill=ink, width=stroke)
    # 旁路攔截閘門
    gate_x = x_end - w * 0.14
    d.line((gate_x, y_byp - h * 0.07, gate_x, y_byp + h * 0.07), fill="#c94038", width=stroke * 2)
    # 動態節點推進
    r = max(5, round(min(w, h) * 0.032))
    mx = x0 + (x_end - x0) * u
    d.ellipse((mx - r, y_main - r, mx + r, y_main + r), fill=accent, outline=ink, width=2)
    bx = x_split + (gate_x - r * 1.4 - x_split) * min(1.0, u * 1.25)
    by = y_main + (y_byp - y_main) * min(1.0, max(0.0, (bx - x_split) / max(1, w * 0.08)))
    d.ellipse((bx - r, by - r, bx + r, by + r), fill="#c94038", outline=ink, width=2)
    font = fit_label(font_at, [data["mainLabel"], data["bypassLabel"]], w * 0.36, min(w * 0.045, h * 0.08))
    d.text((x_end, y_main - h * 0.10), data["mainLabel"], anchor="rm", font=font, fill=accent)
    d.text((gate_x, y_byp + h * 0.13), data["bypassLabel"], anchor="rm", font=font, fill=ink)


def draw_iso_exploded(d, size, parts, t, ink, accent, font_at):
    """等角多層爆炸拆解圖（補完 anatomy 缺口，Painter's Order 由底至頂繪製）。"""
    w, h = size
    u = t * t * (3 - 2 * t)
    n = len(parts)
    cx, base_y = w * 0.36, h * 0.76
    rx, ry = w * 0.22, h * 0.075
    thickness = h * 0.028
    spread = (h * 0.56 / max(1, n - 1)) * (0.25 + 0.75 * u)
    font = fit_label(font_at, parts, w * 0.34, min(w * 0.042, h * 0.07))
    # 由最底層往上繪製確保正確遮擋
    for i in range(n):
        cy = base_y - i * spread
        top = [(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)]
        side_l = [(cx - rx, cy), (cx, cy + ry), (cx, cy + ry + thickness), (cx - rx, cy + thickness)]
        side_r = [(cx + rx, cy), (cx, cy + ry), (cx, cy + ry + thickness), (cx + rx, cy + thickness)]
        is_hero = (i == n - 1)
        d.polygon(side_l, fill="#2e3642" if not is_hero else accent, outline=ink)
        d.polygon(side_r, fill="#1f252e" if not is_hero else "#8f241c", outline=ink)
        d.polygon(top, fill="#495464" if not is_hero else accent, outline=ink)
        # 引線與標註
        lx = cx + rx + w * 0.06
        d.line((cx + rx * 0.72, cy, lx, cy), fill=accent if is_hero else ink, width=2)
        d.text((lx + w * 0.02, cy), parts[i], anchor="lm", font=font, fill=accent if is_hero else ink)


def draw_diagram(canvas,effect,data,t,ink,accent,font_at):
    d = ImageDraw.Draw(canvas)
    if effect == "rank-bars":
        draw_ranking(d,canvas.size,data["series"],t,ink,font_at)
    elif effect == "queue-depth":
        draw_queue(d,canvas.size,data["steps"],t,ink,accent,font_at)
    elif effect == "paved-road":
        draw_paved_road(d,canvas.size,data,t,ink,accent,font_at)
    elif effect == "iso-exploded":
        draw_iso_exploded(d,canvas.size,data["parts"],t,ink,accent,font_at)
    else:
        draw_switch(d,canvas.size,t,data.get("hold",.25),ink,accent)
