import numpy as np, json, sys
from glbio import load_glb, accessor
from collections import Counter
path=sys.argv[1]
j,b=load_glb(path)
ok=True
def chk(c,msg):
    global ok
    print(('PASS ' if c else 'FAIL ')+msg); ok&=bool(c)
# ---- structure
nacc=len(j['accessors'])
for ai,a in enumerate(j['accessors']):
    bv=j['bufferViews'][a['bufferView']]
    sz={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[a['type']]*{5121:1,5123:2,5126:4}[a['componentType']]
    if bv['byteOffset']+bv['byteLength']>len(b) or a['count']*sz>bv['byteLength']: chk(False,f'accessor {ai} out of bounds')
chk(True,'accessors within buffer')
prim=j['meshes'][0]['primitives'][0]
P=accessor(j,b,prim['attributes']['POSITION']); N=accessor(j,b,prim['attributes']['NORMAL']); UV=accessor(j,b,prim['attributes']['TEXCOORD_0'])
JI=accessor(j,b,prim['attributes']['JOINTS_0']).astype(int); JW=accessor(j,b,prim['attributes']['WEIGHTS_0'])
I=accessor(j,b,prim['indices']).astype(int).reshape(-1,3)
skin=j['skins'][0]; nj=len(skin['joints'])
chk(I.max()<len(P) and I.min()==0,f'indices in range (max {I.max()} < {len(P)})')
chk(np.isfinite(P).all() and np.isfinite(N).all() and np.isfinite(UV).all(),'finite attributes')
chk(abs(JW.sum(1)-1).max()<1e-5,f'weights sum to 1 (max err {abs(JW.sum(1)-1).max():.2e})')
chk(JI.max()<nj,f'joint indices < {nj}')
chk(((JW>0).sum(1)<=4).all() and (np.take_along_axis(JW,np.argsort(-JW,1),1)[:,0]>0).all(),'<=4 influences, all verts bound')
chk(abs(np.linalg.norm(N,axis=1)-1).max()<1e-3,'unit normals')
chk(UV.min()>=0 and UV.max()<=1,'UV in 0..1')
# ---- closed manifold after welding by position
q=np.round(P/1e-6).astype(np.int64); _,inv=np.unique(q,axis=0,return_inverse=True); inv=inv.ravel()
W=inv[I]
de=np.concatenate([W[:,[0,1]],W[:,[1,2]],W[:,[2,0]]]); es=np.sort(de,axis=1); n=inv.max()+1
k=es[:,0]*n+es[:,1]; u,cnt=np.unique(k,return_counts=True)
chk((cnt==2).all(),f'closed 2-manifold: edges {len(u)}, all shared by exactly 2 faces ({(cnt!=2).sum()} bad)')
dk=de[:,0]*n+de[:,1]; chk(len(np.unique(dk))==len(dk),'consistent winding (no directed edge reused)')
# seam consistency: same position => same skin weights
order=np.argsort(inv); same=True
sig=np.round(np.concatenate([JI*0+np.argsort(-JW,1)[:,:0].shape[1],JW],1),6) if False else None
Wfull=np.zeros((len(P),nj)); 
for kk in range(4): np.add.at(Wfull,(np.arange(len(P)),JI[:,kk]),JW[:,kk])
maxdiff=0
first={}
for v in range(len(P)):
    g=inv[v]
    if g in first: maxdiff=max(maxdiff,abs(Wfull[v]-Wfull[first[g]]).max())
    else: first[g]=v
chk(maxdiff<1e-6,f'identical skin weights on all UV-seam duplicates (max diff {maxdiff:.1e}) -> no cracks when animated')
a=P[I[:,0]];bb=P[I[:,1]];c=P[I[:,2]]
vol=np.einsum('ij,ij->i',a,np.cross(bb,c)).sum()/6
chk(vol>0,f'outward orientation (volume {vol:.4f})')
# ---- independent glTF evaluation
nodes=j['nodes']; 
def qmat(q):
    x,y,z,w=q
    return np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])
def slerp(a,b_,t):
    d=a@b_
    if d<0: b_=-b_; d=-d
    if d>0.9995: r=a+t*(b_-a); return r/np.linalg.norm(r)
    th=np.arccos(d); return (np.sin((1-t)*th)*a+np.sin(t*th)*b_)/np.sin(th)
parent={}
for i,nd in enumerate(nodes):
    for c in nd.get('children',[]): parent[c]=i
IBM=accessor(j,b,skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
def eval_anim(anim,t):
    TR={i:np.array(n.get('translation',[0,0,0]),float) for i,n in enumerate(nodes)}
    RO={i:np.array(n.get('rotation',[0,0,0,1]),float) for i,n in enumerate(nodes)}
    if anim is not None:
        for ch in anim['channels']:
            s=anim['samplers'][ch['sampler']]; ts=accessor(j,b,s['input']); vs=accessor(j,b,s['output']).astype(float)
            tt=np.clip(t,ts[0],ts[-1]); k=min(max(np.searchsorted(ts,tt,side='right')-1,0),len(ts)-2); f=(tt-ts[k])/(ts[k+1]-ts[k])
            node=ch['target']['node']
            if ch['target']['path']=='rotation': RO[node]=slerp(vs[k],vs[k+1],f)
            else: TR[node]=vs[k]*(1-f)+vs[k+1]*f
    G={}
    def world(i):
        if i in G: return G[i]
        L=np.eye(4); L[:3,:3]=qmat(RO[i]); L[:3,3]=TR[i]
        G[i]=world(parent[i])@L if i in parent else L; return G[i]
    return np.array([world(jn) for jn in skin['joints']])
def skinned(anim,t):
    Wm=eval_anim(anim,t); M=Wm@IBM
    Ph=np.concatenate([P.astype(float),np.ones((len(P),1))],1); out=np.zeros((len(P),3))
    for kk in range(4): out+=JW[:,kk:kk+1]*np.einsum('vij,vj->vi',M[JI[:,kk]],Ph)[:,:3]
    return out
rest=skinned(None,0)
chk(abs(rest-P).max()<1e-5,f'bind pose reproduces mesh exactly (err {abs(rest-P).max():.1e})')
import sampler
from skin import world_mats, skin_points
from sampler import sample_clip, P as Ps, JI as JIs, JW as JWs
# compare gltf-evaluated pose vs python pose at welded vertices
for an in j['animations']:
    nm=an['name']; t,Q,H=sample_clip(nm)
    worst=0
    for fi in (0,len(t)//3,2*len(t)//3,len(t)-1):
        sk=skinned(an,t[fi])
        rots={sampler.SKIN[jj]:Q[fi,jj] for jj in range(len(sampler.SKIN))}
        pp=skin_points(Ps,JIs,JWs,world_mats(rots,trans={'Hips':H[fi]}))
        # map gltf vertices back to welded ids by position
        d_=np.linalg.norm(Ps[:,None,:]-P[None,:2000,:],axis=2) if False else None
        # compare through nearest rest vertex (positions identical for welded ids)
        from scipy.spatial import cKDTree
        tr=cKDTree(P); _,ix=tr.query(Ps)
        worst=max(worst,abs(sk[ix]-pp).max())
    chk(worst<2e-4,f'clip {nm:9s} glTF-evaluated pose == pipeline pose (max err {worst:.1e}); dur {an["samplers"] and accessor(j,b,an["samplers"][0]["input"])[-1]:.3f}s')
    # ground contact / sanity on locomotion
    if nm in ('walk','run','idle'):
        mins=[skinned(an,tt)[:,1].min() for tt in np.linspace(0,accessor(j,b,an['samplers'][0]['input'])[-1],13)]
        print(f'       lowest vertex y over {nm}: min {min(mins):+.4f} max {max(mins):+.4f}')
# loop closure
for an in j['animations']:
    nm=an['name']
    if nm in ('idle','walk','run','study'):
        ts=accessor(j,b,an['samplers'][0]['input']); a0=skinned(an,ts[0]); a1=skinned(an,ts[-1])
        chk(abs(a0-a1).max()<1e-4,f'loop seam closes for {nm} (err {abs(a0-a1).max():.1e})')
print('ALL OK' if ok else 'SOME CHECKS FAILED')
