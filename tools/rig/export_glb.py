import numpy as np, json, struct, io, sys
from collections import defaultdict
from glbio import load_glb
from load_simp import load_simp
from rigdefs import SKIN, J
from skin import REST, LOCAL_T, PAR, INVBIND
from anim import CLIPS, UPPER_ACTION
import sampler

CREASE_DEG = 60.0

def corner_normals(P, F, crease_deg=CREASE_DEG):
    a = P[F[:, 0]]; b = P[F[:, 1]]; c = P[F[:, 2]]
    fn = np.cross(b - a, c - a); fl = np.linalg.norm(fn, axis=1, keepdims=True); fn = fn / np.maximum(fl, 1e-30)
    # angle weights per corner
    ang = np.zeros((len(F), 3))
    for k in range(3):
        e1 = P[F[:, (k + 1) % 3]] - P[F[:, k]]; e2 = P[F[:, (k + 2) % 3]] - P[F[:, k]]
        ang[:, k] = np.arccos(np.clip(np.einsum('ij,ij->i', e1, e2) / np.maximum(np.linalg.norm(e1, axis=1) * np.linalg.norm(e2, axis=1), 1e-30), -1, 1))
    vf = defaultdict(list)
    for fi, f in enumerate(F):
        for k in range(3): vf[int(f[k])].append((fi, k))
    cth = np.cos(np.radians(crease_deg))
    CN = np.zeros((len(F), 3, 3))
    for v, lst in vf.items():
        fis = np.array([x[0] for x in lst]); ks = np.array([x[1] for x in lst])
        nrm = fn[fis]; w = ang[fis, ks][:, None]
        for (fi, k) in lst:
            m = (nrm @ fn[fi]) > cth
            s = (nrm[m] * w[m]).sum(0)
            n = np.linalg.norm(s)
            CN[fi, k] = s / n if n > 1e-12 else fn[fi]
    return CN

def build_vertices(P, F, UV, CN, JI, JW):
    key = {}
    pos = []; uv = []; nr = []; ji = []; jw = []; idx = np.zeros(F.shape, np.int64); wid = []
    for fi in range(len(F)):
        for k in range(3):
            v = int(F[fi, k]); u = UV[fi, k]; n = CN[fi, k]
            kk = (v, int(round(u[0] * 1e5)), int(round(u[1] * 1e5)), int(round(n[0] * 500)), int(round(n[1] * 500)), int(round(n[2] * 500)))
            j = key.get(kk)
            if j is None:
                j = len(pos); key[kk] = j
                pos.append(P[v]); uv.append(u); nr.append(n); ji.append(JI[v]); jw.append(JW[v]); wid.append(v)
            idx[fi, k] = j
    return (np.array(pos), np.array(uv), np.array(nr), np.array(ji), np.array(jw), idx, np.array(wid))

class Buf:
    def __init__(self): self.data = bytearray(); self.views = []; self.acc = []
    def add_view(self, arr_bytes, target=None):
        while len(self.data) % 4: self.data.append(0)
        off = len(self.data); self.data += arr_bytes
        v = {'buffer': 0, 'byteOffset': off, 'byteLength': len(arr_bytes)}
        if target: v['target'] = target
        self.views.append(v); return len(self.views) - 1
    def add_acc(self, view, ctype, count, typ, mn=None, mx=None, normalized=False):
        a = {'bufferView': view, 'componentType': ctype, 'count': int(count), 'type': typ}
        if mn is not None: a['min'] = [float(x) for x in mn]; a['max'] = [float(x) for x in mx]
        if normalized: a['normalized'] = True
        self.acc.append(a); return len(self.acc) - 1

def main(out_path, simp_path='simp_18k.bin', verbose=True):
    d = np.load('mesh_clean.npz'); P0 = d['P']
    P, F, UV, orig = load_simp(simp_path, P0)
    Wd = np.load('weights_v2.npz'); JI, JW = Wd['JI'], Wd['JW']
    # drop slivers: none expected, but report
    CN = corner_normals(P, F)
    pos, uv, nr, ji, jw, idx, wid = build_vertices(P, F, UV, CN, JI, JW)
    if verbose: print('welded verts', len(P), 'faces', len(F), '-> gpu verts', len(pos))
    j0, binchunk = load_glb('/mnt/user-data/uploads/echo_human.glb')
    # textures: keep original JPEG bytes for base color + normal
    def img_bytes(i):
        bv = j0['bufferViews'][j0['images'][i]['bufferView']]
        o = bv.get('byteOffset', 0); return binchunk[o:o + bv['byteLength']]
    mats = j0['materials'][0]
    if verbose: print('source material', json.dumps(mats)[:400])
    base_i = j0['textures'][mats['pbrMetallicRoughness']['baseColorTexture']['index']]['source']
    norm_i = j0['textures'][mats['normalTexture']['index']]['source']
    B = Buf()
    # ---- mesh
    ib = idx.astype(np.uint16).ravel().tobytes()
    v_i = B.add_view(ib, 34963); a_i = B.add_acc(v_i, 5123, idx.size, 'SCALAR')
    pf = pos.astype(np.float32); v_p = B.add_view(pf.tobytes(), 34962)
    a_p = B.add_acc(v_p, 5126, len(pf), 'VEC3', pf.min(0), pf.max(0))
    nf = nr.astype(np.float32); v_n = B.add_view(nf.tobytes(), 34962); a_n = B.add_acc(v_n, 5126, len(nf), 'VEC3')
    uf = uv.astype(np.float32); v_u = B.add_view(uf.tobytes(), 34962); a_u = B.add_acc(v_u, 5126, len(uf), 'VEC2')
    jb = ji.astype(np.uint8); jb[jw <= 0] = 0
    v_j = B.add_view(jb.tobytes(), 34962); a_j = B.add_acc(v_j, 5121, len(jb), 'VEC4')
    wf = jw.astype(np.float32); wf /= wf.sum(1, keepdims=True)
    v_w = B.add_view(wf.tobytes(), 34962); a_w = B.add_acc(v_w, 5126, len(wf), 'VEC4')
    ibm = np.array([m.T for m in INVBIND], np.float32)      # column-major
    v_b = B.add_view(ibm.tobytes()); a_b = B.add_acc(v_b, 5126, len(ibm), 'MAT4')
    # ---- images
    images = []; bviews = []
    for ii in (base_i, norm_i):
        vv = B.add_view(img_bytes(ii)); images.append({'bufferView': vv, 'mimeType': 'image/jpeg'})
    # ---- nodes: joints 0..n-1 in SKIN order, then mesh node
    nodes = []
    for i, n in enumerate(SKIN):
        node = {'name': n, 'translation': [float(x) for x in (REST[i] if PAR[i] < 0 else LOCAL_T[i])]}
        ch = [k for k in range(len(SKIN)) if PAR[k] == i]
        if ch: node['children'] = ch
        nodes.append(node)
    mesh_node = len(nodes)
    nodes.append({'name': 'EchoHuman', 'mesh': 0, 'skin': 0})
    # ---- animations
    animations = []
    for name, (fn, dur, loop, group, fps) in CLIPS.items():
        t, Q, H = sampler.sample_clip(name)
        tv = B.add_view(t.astype(np.float32).tobytes()); ta = B.add_acc(tv, 5126, len(t), 'SCALAR', [t.min()], [t.max()])
        samplers = []; channels = []
        def add_chan(node, path, arr, typ):
            ov = B.add_view(arr.astype(np.float32).tobytes()); oa = B.add_acc(ov, 5126, len(arr), typ)
            samplers.append({'input': ta, 'output': oa, 'interpolation': 'LINEAR'})
            channels.append({'sampler': len(samplers) - 1, 'target': {'node': node, 'path': path}})
        ntr = 0
        for i, n in enumerate(SKIN):
            q = Q[:, i]
            if np.abs(q - np.array([0, 0, 0, 1.0])).max() < 1e-6 and not (group == 'upper' and n in UPPER_ACTION and False):
                continue
            add_chan(i, 'rotation', q, 'VEC4'); ntr += 1
        if np.abs(H).max() > 1e-7:
            add_chan(0, 'translation', REST[0] + H, 'VEC3')
        animations.append({'name': name, 'samplers': samplers, 'channels': channels})
        if verbose: print(f'clip {name:9s} frames {len(t):3d} dur {t[-1]:.3f}s rot tracks {ntr} loop={loop}')
    gltf = {
        'asset': {'version': '2.0', 'generator': 'echoworld rig pipeline'},
        'scene': 0, 'scenes': [{'name': 'Scene', 'nodes': [0, mesh_node]}],
        'nodes': nodes,
        'meshes': [{'name': 'EchoHumanMesh', 'primitives': [{'attributes': {'POSITION': a_p, 'NORMAL': a_n, 'TEXCOORD_0': a_u, 'JOINTS_0': a_j, 'WEIGHTS_0': a_w}, 'indices': a_i, 'material': 0, 'mode': 4}]}],
        'skins': [{'name': 'EchoHumanSkin', 'joints': list(range(len(SKIN))), 'skeleton': 0, 'inverseBindMatrices': a_b}],
        'materials': [{'name': 'EchoHumanMat', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0.0, 'roughnessFactor': 1.0},
                       'normalTexture': {'index': 1}, 'doubleSided': False}],
        'textures': [{'source': 0, 'sampler': 0}, {'source': 1, 'sampler': 0}],
        'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071}],
        'images': images, 'animations': animations,
        'accessors': B.acc, 'bufferViews': B.views,
    }
    # keep the original sampler wrap if the source used repeat
    gltf['buffers'] = [{'byteLength': len(B.data)}]
    js = json.dumps(gltf, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    bn = bytes(B.data)
    while len(bn) % 4: bn += b'\0'
    total = 12 + 8 + len(js) + 8 + len(bn)
    with open(out_path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack('<II', len(bn), 0x004E4942)); f.write(bn)
    if verbose: print('wrote', out_path, total / 1024, 'KB')
    return gltf

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'echo_human_rigged.glb')
