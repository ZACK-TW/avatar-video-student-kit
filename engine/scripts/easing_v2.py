"""v2 確定性物理緩動與拍二節奏函式庫（純標準庫，零外部依賴）。"""

import math


def clamp01(u):
    return 0.0 if u <= 0.0 else (1.0 if u >= 1.0 else float(u))


def smoothstep(u):
    u = clamp01(u)
    return u * u * (3.0 - 2.0 * u)


def ease_out_expo(u):
    u = clamp01(u)
    return 1.0 if u >= 1.0 else 1.0 - math.pow(2.0, -10.0 * u)


def ease_out_back(u, overshoot=1.35):
    u = clamp01(u)
    c3 = overshoot + 1.0
    return 1.0 + c3 * math.pow(u - 1.0, 3) + overshoot * math.pow(u - 1.0, 2)


def spring(u, stiffness=180.0, damping=18.0, mass=1.0, duration_sec=0.65):
    """確定性阻尼彈簧曲線（解析解，支援任意 seek，不依賴前一幀狀態）。"""
    u = clamp01(u)
    if u <= 0.0:
        return 0.0
    if u >= 1.0:
        return 1.0
    t = u * duration_sec
    w0 = math.sqrt(stiffness / mass)
    zeta = damping / (2.0 * math.sqrt(stiffness * mass))
    if zeta < 1.0:
        wd = w0 * math.sqrt(1.0 - zeta * zeta)
        val = 1.0 - math.exp(-zeta * w0 * t) * (
            math.cos(wd * t) + (zeta * w0 / wd) * math.sin(wd * t)
        )
    else:
        val = 1.0 - math.exp(-w0 * t) * (1.0 + w0 * t)
    return max(0.0, min(1.12, val))


def step_on_twos(frame, step=2):
    """拍二量化（例如 30fps 下採 15/12fps 手作節奏，鏡頭維持拍一）。"""
    step = max(1, int(step))
    return (int(frame) // step) * step


def eval_curve(u, name="smoothstep"):
    if name == "spring":
        return spring(u)
    if name == "expo":
        return ease_out_expo(u)
    if name == "back":
        return ease_out_back(u)
    if name == "linear":
        return clamp01(u)
    return smoothstep(u)
