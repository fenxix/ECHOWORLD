import numpy as np
def rot_y(a):
    c,s=np.cos(a),np.sin(a); return np.array([[c,0,s],[0,1,0],[-s,0,c]])
def rot_x(a):
    c,s=np.cos(a),np.sin(a); return np.array([[1,0,0],[0,c,-s],[0,s,c]])
def sample_tex(tex,uv):
    h,w=tex.shape[:2]
    u=np.clip(uv[...,0],0,1)*(w-1); v=np.clip(uv[...,1],0,1)*(h-1)   # glTF uv origin top-left: v used directly as row
    x0=np.floor(u).astype(int); y0=np.floor(v).astype(int); x1=np.minimum(x0+1,w-1); y1=np.minimum(y0+1,h-1)
    fx=(u-x0)[...,None]; fy=(v-y0)[...,None]
    t=tex.astype(np.float32)
    return (t[y0,x0]*(1-fx)*(1-fy)+t[y0,x1]*fx*(1-fy)+t[y1,x0]*(1-fx)*fy+t[y1,x1]*fx*fy)
def render(P,F,CUV,VN,tex,yaw=0.,pitch=0.,size=700,center=(0,0.5,0),scale=None,bg=(36,38,48),
           shade='smooth',light=(0.35,0.55,0.75),amb=0.55,ssaa=1,color_override=None,wire=False):
    """P (V,3) positions; F (T,3); CUV (T,3,2) corner uv or None; VN (V,3) vertex normals or (T,3,3) corner normals.
    Orthographic, camera at +z looking to -z after yaw. returns uint8 image"""
    S=size*ssaa
    M=rot_x(pitch)@rot_y(yaw)
    Q=(P-np.array(center))@M.T
    if scale is None: scale=S*0.9
    else: scale=scale*ssaa
    X=Q[:,0]*scale+S/2; Y=S/2-Q[:,1]*scale; Z=Q[:,2]
    if VN is not None:
        VNr=VN@M.T
    L=np.array(light,float); L/=np.linalg.norm(L)
    img=np.zeros((S,S,3),np.float32); img[:]=bg
    zb=np.full((S,S),-1e9,np.float32)
    # face normal for backface cull
    a=Q[F[:,0]];b=Q[F[:,1]];c=Q[F[:,2]]
    fn=np.cross(b-a,c-a)
    vis=fn[:,2]>0
    for t in np.where(vis)[0]:
        i0,i1,i2=F[t]
        x0,y0,x1,y1,x2,y2=X[i0],Y[i0],X[i1],Y[i1],X[i2],Y[i2]
        minx=int(max(0,np.floor(min(x0,x1,x2)))); maxx=int(min(S-1,np.ceil(max(x0,x1,x2))))
        miny=int(max(0,np.floor(min(y0,y1,y2)))); maxy=int(min(S-1,np.ceil(max(y0,y1,y2))))
        if minx>maxx or miny>maxy: continue
        den=(y1-y2)*(x0-x2)+(x2-x1)*(y0-y2)
        if abs(den)<1e-12: continue
        xs=np.arange(minx,maxx+1)+0.5; ys=np.arange(miny,maxy+1)+0.5
        gx,gy=np.meshgrid(xs,ys)
        w0=((y1-y2)*(gx-x2)+(x2-x1)*(gy-y2))/den
        w1=((y2-y0)*(gx-x2)+(x0-x2)*(gy-y2))/den
        w2=1-w0-w1
        m=(w0>=-1e-4)&(w1>=-1e-4)&(w2>=-1e-4)
        if not m.any(): continue
        z=w0*Z[i0]+w1*Z[i1]+w2*Z[i2]
        sub=zb[miny:maxy+1,minx:maxx+1]
        m&=z>sub
        if not m.any(): continue
        sub[m]=z[m]
        if color_override is not None:
            col=np.broadcast_to(np.asarray(color_override[t],np.float32),(m.sum(),3))
        else:
            if CUV is not None and tex is not None:
                uv=w0[m][:,None]*CUV[t,0]+w1[m][:,None]*CUV[t,1]+w2[m][:,None]*CUV[t,2]
                col=sample_tex(tex,uv)
            else: col=np.full((m.sum(),3),170,np.float32)
        if shade=='flat' or VN is None:
            n=fn[t]/ (np.linalg.norm(fn[t])+1e-30); lam=np.full(m.sum(),max(0,n@L))
        else:
            if VN.ndim==3: nn=w0[m][:,None]*VN[t,0]+w1[m][:,None]*VN[t,1]+w2[m][:,None]*VN[t,2]
            else: nn=w0[m][:,None]*VNr[i0]+w1[m][:,None]*VNr[i1]+w2[m][:,None]*VNr[i2]
            if VN.ndim==3: nn=nn@M.T
            nn/=np.linalg.norm(nn,axis=1,keepdims=True)+1e-30
            lam=np.clip(nn@L,0,1)
        sh=amb+(1-amb)*lam
        out=img[miny:maxy+1,minx:maxx+1]
        out[m]=col*sh[:,None]
    img=np.clip(img,0,255).astype(np.uint8)
    if ssaa>1:
        import cv2
        img=cv2.resize(img,(size,size),interpolation=cv2.INTER_AREA)
    return img
def smooth_normals(P,F,crease_deg=None):
    """returns per-vertex smooth normals (angle weighted)"""
    a=P[F[:,0]];b=P[F[:,1]];c=P[F[:,2]]
    fn=np.cross(b-a,c-a); fl=np.linalg.norm(fn,axis=1,keepdims=True); fn=fn/(fl+1e-30)
    N=np.zeros_like(P)
    for k in range(3):
        p0=P[F[:,k]];p1=P[F[:,(k+1)%3]];p2=P[F[:,(k+2)%3]]
        e1=p1-p0;e2=p2-p0
        ang=np.arccos(np.clip(np.einsum('ij,ij->i',e1,e2)/(np.linalg.norm(e1,axis=1)*np.linalg.norm(e2,axis=1)+1e-30),-1,1))
        np.add.at(N,F[:,k],fn*ang[:,None])
    return N/(np.linalg.norm(N,axis=1,keepdims=True)+1e-30)
