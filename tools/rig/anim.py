"""Procedural animation clips for the rigged character.
Pose = dict bone -> (rx, ry, rz) degrees (local, rest orientation is identity, bone axes = world axes)
Conventions (character faces +Z, left = +X, up = +Y):
  hanging limb (points -Y):  rx<0 swings it FORWARD, rx>0 BACKWARD ; rz>0 moves tip toward +X
  upright bone (points +Y):  rx>0 leans FORWARD ; ry>0 turns face toward +X
"""
import numpy as np
from skin import euler_q, world_mats, skin_points, SKIN

PI2 = 2 * np.pi
def sw(p): return np.sin(PI2 * p)
def cw(p): return np.cos(PI2 * p)
def smooth(u): u = np.clip(u, 0, 1); return u * u * (3 - 2 * u)
def pulse(u, a, b, c, d):
    """0 -> 1 between a..b, hold to c, back to 0 at d (smoothstep edges)"""
    return smooth((u - a) / (b - a)) * (1 - smooth((u - c) / (d - c)))

ARM_K = {'L': 0.25, 'R': 1.0}   # left hand rests on the belt in the source model (fused geometry)
LEG_L = 0.51          # leg length in metres once the model is scaled to 1.7 m (used for stride math)
UPPER_ACTION = ['Spine', 'Chest', 'Neck', 'Head', 'Shoulder_L', 'Shoulder_R', 'UpperArm_L', 'UpperArm_R',
                'LowerArm_L', 'LowerArm_R', 'Hand_L', 'Hand_R']
CLOAK = ['CloakBack1', 'CloakBack2', 'CloakBack3', 'CloakSide_L', 'CloakSide2_L', 'CloakSide_R', 'CloakSide2_R']
LOWER = ['Hips', 'UpperLeg_L', 'LowerLeg_L', 'Foot_L', 'Toe_L', 'UpperLeg_R', 'LowerLeg_R', 'Foot_R', 'Toe_R']

def cloak_pose(p, lean, amp, lag, speed_phase_mult=2, side_out=3.0, flutter=1.0):
    """cloak chain: lean (deg, bottom swings back) + travelling wave with lag"""
    out = {}
    for i, n in enumerate(['CloakBack1', 'CloakBack2', 'CloakBack3']):
        k = i + 1
        out[n] = (lean * (0.5 + 0.35 * k) + amp * k * sw(speed_phase_mult * p - lag * k), 0.8 * flutter * k * sw(p - 0.2 * k), 0)
    for s, sg in (('L', 1), ('R', -1)):
        out[f'CloakSide_{s}'] = (lean * 0.6 + amp * 0.8 * sw(speed_phase_mult * p - lag), 0, sg * (side_out + flutter * 1.2 * sw(speed_phase_mult * p - lag - 0.1 * sg)))
        out[f'CloakSide2_{s}'] = (lean * 0.5 + amp * 1.4 * sw(speed_phase_mult * p - 2 * lag), 0, sg * (side_out * 0.8 + flutter * 2.0 * sw(speed_phase_mult * p - 2 * lag)))
    return out

# ------------------------------------------------------------------ locomotion (phase 0..1 per full stride)
LEG_U = 0.30          # leg length in model units (hip joint to ground)

def foot_track(ph, sigma, A_deg, bias_deg):
    """Hip angle (deg, +forward) so that the stance foot moves at CONSTANT speed (no ground sliding),
    swing phase = cubic Hermite matching the stance velocity. returns (f_deg, swing_s or -1 in stance)"""
    ph = ph % 1.0
    if ph < sigma:
        p = 1 - 2 * ph / sigma; s_sw = -1.0
    else:
        s = (ph - sigma) / (1 - sigma); s_sw = s
        c = 2 * (1 - sigma) / sigma
        h00 = 2 * s**3 - 3 * s**2 + 1; h10 = s**3 - 2 * s**2 + s; h01 = -2 * s**3 + 3 * s**2; h11 = s**3 - s**2
        p = h00 * (-1) + h10 * (-c) + h01 * 1 + h11 * (-c)
    x = p * np.sin(np.radians(A_deg)) + np.sin(np.radians(bias_deg))
    return np.degrees(np.arcsin(np.clip(x, -0.99, 0.99))), s_sw

def _gait(p, sigma, A, bias, K, kbase, k_stance, foot_c, arm_amp, elbow, pelvis, spine_tw, lean, head_lean, cl):
    pose = {}
    fs = {}
    for s, ph, sg in (('L', p, 1), ('R', p + 0.5, -1)):
        f, sw_ = foot_track(ph, sigma, A, bias)
        fs[s] = f
        k = kbase + (K * np.sin(np.pi * sw_) ** 1.1 if sw_ >= 0 else k_stance * np.sin(np.pi * ((ph % 1.0) / sigma)))
        pose[f'UpperLeg_{s}'] = (-f, 0, sg * 1.5)
        pose[f'LowerLeg_{s}'] = (k, 0, 0)
        pose[f'Foot_{s}'] = (foot_c[0] * f - foot_c[1] * k + foot_c[2], 0, 0)
        pose[f'Toe_{s}'] = (24 * max(0.0, (sw_ if sw_ >= 0 else 0.0) * 0 + (np.sin(np.pi * ((ph % 1.0) / sigma)) ** 8 if (ph % 1.0) < sigma and (ph % 1.0) > 0.8 * sigma else 0.0)), 0, 0)
        kk = ARM_K[s]
        a = -arm_amp * (f - bias) * kk
        pose[f'UpperArm_{s}'] = (-a, 0, sg * (4 + 2 * np.cos(PI2 * ph)))
        pose[f'LowerArm_{s}'] = (-(elbow[0] + elbow[1] * max(0.0, a / 20.0)) * (1 if s == 'R' else 0.3), 0, 0)
        pose[f'Hand_{s}'] = (-6, 0, 0)
    g = (fs['L'] - fs['R']) / (2 * A)                     # +1 : left leg far forward
    sway = np.cos(PI2 * (p - sigma / 2))                  # +1 : weight on the left leg
    pose['Hips'] = (lean * 0.4 + 1.2 * np.cos(2 * PI2 * p), -pelvis * g, 2.4 * sway)
    pose['Spine'] = (lean, spine_tw * g, -1.5 * sway)
    pose['Chest'] = (lean * 0.5 + 1.0 * np.cos(2 * PI2 * p), spine_tw * 0.9 * g, -1.5 * sway)
    pose['Neck'] = (-lean * 0.3, -spine_tw * 0.4 * g, 0)
    pose['Head'] = (head_lean + 1.2 * np.cos(2 * PI2 * p), -(spine_tw * 1.1 - pelvis) * g * 0.5, 1.2 * sway)
    for s, sg in (('L', 1), ('R', -1)):
        pose[f'Shoulder_{s}'] = (0, -sg * 2.0 * g * (1 if s == 'L' else -1) * 0.5, 0)
    pose.update(cloak_pose(p, **cl))
    return pose, 0.5 * sigma

def walk(p):
    return _gait(p, sigma=0.56, A=38.0, bias=2.0, K=50.0, kbase=2.0, k_stance=10.0, foot_c=(0.9, 0.6, 0.0),
                 arm_amp=0.75, elbow=(8, 8), pelvis=6.0, spine_tw=5.0, lean=3.0, head_lean=-3.0,
                 cl=dict(lean=3.0, amp=2.5, lag=0.07, side_out=3.0, flutter=1.0))[0], 0.0

def run(p):
    return _gait(p, sigma=0.37, A=46.0, bias=7.0, K=96.0, kbase=12.0, k_stance=16.0, foot_c=(0.55, 0.35, 8.0),
                 arm_amp=1.0, elbow=(38, 12), pelvis=9.0, spine_tw=8.0, lean=9.0, head_lean=-8.0,
                 cl=dict(lean=11.0, amp=5.0, lag=0.08, side_out=5.0, flutter=2.0))[0], 0.0

# ------------------------------------------------------------------ idle (t in 0..1 over 3.2 s)
def idle(p):
    b = sw(p)
    pose = {}
    pose['Hips'] = (0, 1.2 * sw(p + 0.15), 0.9 * sw(p + 0.35))
    pose['Spine'] = (-0.8 * b, 0.8 * sw(p + 0.1), 0)
    pose['Chest'] = (-1.8 * b, 1.2 * sw(p + 0.2), 0.5 * sw(p + 0.3))
    pose['Neck'] = (1.2 * b, 0, 0)
    pose['Head'] = (1.0 * sw(p + 0.4) + 0.8 * b, 5.0 * sw(p + 0.1), 1.5 * sw(p + 0.55))
    for s, sg in (('L', 1), ('R', -1)):
        pose[f'Shoulder_{s}'] = (0, 0, sg * 1.5 * b)
        kk = 1.0 if s == 'R' else 0.4
        pose[f'UpperArm_{s}'] = (2.0 * kk * sw(p + 0.5 + 0.08 * sg), 0, sg * (3.0 + 1.0 * b) * kk)
        pose[f'LowerArm_{s}'] = (-6.0 * kk - 1.5 * kk * sw(p + 0.6 + 0.08 * sg), 0, 0)
        pose[f'Hand_{s}'] = (-3.0, 0, 0)
    pose.update(cloak_pose(p, lean=0.5, amp=1.6, lag=0.05, speed_phase_mult=1, side_out=0.8, flutter=0.8))
    return pose, 0.0

# ------------------------------------------------------------------ actions (upper body only, u in 0..1)
def _neutral_upper():
    d = {n: (0.0, 0.0, 0.0) for n in UPPER_ACTION}
    for s, sg in (('L', 1), ('R', -1)):
        d[f'UpperArm_{s}'] = (0, 0, sg * 3.0)
        d[f'LowerArm_{s}'] = (-6.0, 0, 0)
        d[f'Hand_{s}'] = (-3.0, 0, 0)
    return d

def _add(d, name, rx=0, ry=0, rz=0):
    o = d[name]; d[name] = (o[0] + rx, o[1] + ry, o[2] + rz)

def collect(u):
    """lean forward and reach down with the right hand, grab, return"""
    d = _neutral_upper()
    down = pulse(u, 0.0, 0.32, 0.55, 0.92)               # 0..1..0 : bending down
    grab = pulse(u, 0.30, 0.45, 0.50, 0.62)               # fingers close
    lift = pulse(u, 0.50, 0.68, 0.74, 0.96)               # hand rises toward chest
    _add(d, 'Spine', 20 * down); _add(d, 'Chest', 14 * down, -6 * down); _add(d, 'Neck', 8 * down); _add(d, 'Head', 6 * down - 8 * lift)
    _add(d, 'UpperArm_R', -62 * down + 32 * lift, 0, -8 * down)
    _add(d, 'LowerArm_R', -18 * down - 40 * lift)
    _add(d, 'Hand_R', -10 * down - 14 * grab)
    _add(d, 'UpperArm_L', -4 * down)
    _add(d, 'Shoulder_R', 0, 0, -3 * down)
    return d

def interact(u):
    """short reach forward with the right hand (door / panel)"""
    d = _neutral_upper()
    r = pulse(u, 0.0, 0.30, 0.55, 0.95)
    tap = 1 - 0.35 * pulse(u, 0.38, 0.45, 0.5, 0.58)
    _add(d, 'Spine', 6 * r); _add(d, 'Chest', 4 * r, -8 * r); _add(d, 'Head', -4 * r, -6 * r)
    _add(d, 'UpperArm_R', -78 * r * tap, 0, -4 * r)
    _add(d, 'LowerArm_R', -28 * r)
    _add(d, 'Hand_R', 6 * r)
    return d

def study(u):
    """loop: right hand raised to the visor, head scans left and right"""
    d = _neutral_upper()
    scan = sw(u)
    _add(d, 'Spine', 4); _add(d, 'Chest', 3, 6 * scan)
    _add(d, 'Neck', 0, 8 * scan); _add(d, 'Head', 3 + 1.5 * sw(2 * u), 12 * scan, 2.0 * sw(u + 0.25))
    _add(d, 'UpperArm_R', -58 + 3 * sw(2 * u), 0, -14)
    _add(d, 'LowerArm_R', -88 - 4 * sw(2 * u))
    _add(d, 'Hand_R', -8)
    _add(d, 'Shoulder_R', 0, 0, 2.0)
    _add(d, 'UpperArm_L', -2 + 1 * sw(u + 0.4))
    return d

def scan_use(u):
    """right arm rises forward and opens: the echo-scanner pulse (left hand stays on the belt)"""
    d = _neutral_upper()
    up = pulse(u, 0.0, 0.28, 0.62, 0.95)
    open_ = pulse(u, 0.28, 0.5, 0.62, 0.9)
    pul = sw(4 * u) * pulse(u, 0.3, 0.4, 0.6, 0.7)
    _add(d, 'Spine', -3 * up); _add(d, 'Chest', -5 * up - 1.5 * pul); _add(d, 'Head', -7 * up)
    _add(d, 'UpperArm_R', -82 * up + 10 * open_, 0, 14 * up - 44 * open_)
    _add(d, 'LowerArm_R', -22 * up - 8 * pul)
    _add(d, 'Hand_R', -10 * up)
    _add(d, 'Shoulder_R', 0, 0, -3 * up)
    _add(d, 'UpperArm_L', -6 * up); _add(d, 'Shoulder_L', 0, 0, 2 * up)
    return d

def lantern(u):
    """right arm lifts the lantern up, a beat, and lowers"""
    d = _neutral_upper()
    up = pulse(u, 0.0, 0.35, 0.62, 0.95)
    tilt = sw(2 * u) * pulse(u, 0.3, 0.45, 0.6, 0.75)
    _add(d, 'Chest', -3 * up, 5 * up); _add(d, 'Head', -5 * up + 1 * tilt, -6 * up)
    _add(d, 'UpperArm_R', -88 * up, 0, -18 * up)
    _add(d, 'LowerArm_R', -52 * up + 6 * tilt)
    _add(d, 'Hand_R', -8 * up)
    _add(d, 'Shoulder_R', 0, 0, -4 * up)
    return d

def action_pose(fn, u):
    d = fn(u)
    return d, 0.0

# clip table: name -> (fn, duration seconds, loop, group, fps)
CLIPS = {
    'idle': (idle, 3.2, True, 'full', 30),
    'walk': (walk, 0.70, True, 'full', 30),
    'run': (run, 0.50, True, 'full', 30),
    'collect': (lambda p: (collect(p), 0), 1.0, False, 'upper', 30),
    'interact': (lambda p: (interact(p), 0), 0.8, False, 'upper', 30),
    'study': (lambda p: (study(p), 0), 2.4, True, 'upper', 30),
    'scan': (lambda p: (scan_use(p), 0), 1.4, False, 'upper', 30),
    'lantern': (lambda p: (lantern(p), 0), 1.0, False, 'upper', 30),
}

def pose_to_quats(pose):
    return {n: euler_q(*v) for n, v in pose.items()}
