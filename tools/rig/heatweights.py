import numpy as np, scipy.sparse as sp, scipy.ndimage as ndi
from scipy.sparse.linalg import splu, cg, LinearOperator

def seg_closest(pts,a,b):
    ab=b-a; t=np.clip(((pts-a)@ab)/(ab@ab),0,1)
    c=a+t[:,None]*ab
    return np.linalg.norm(pts-c,axis=1),c

def voxelize(P,F,h,pad=4):
    lo=P.min(0)-pad*h; hi=P.max(0)+pad*h
    dims=np.ceil((hi-lo)/h).astype(int)+1
    a=P[F[:,0]];b=P[F[:,1]];c=P[F[:,2]]
    area=np.linalg.norm(np.cross(b-a,c-a),axis=1)/2
    cnt=np.maximum(2,np.ceil(area/(h*h/10)).astype(int)+1)
    fi=np.repeat(np.arange(len(F)),cnt)
    rng=np.random.default_rng(1)
    r1=np.sqrt(rng.random(len(fi)));r2=rng.random(len(fi))
    S=(1-r1)[:,None]*a[fi]+(r1*(1-r2))[:,None]*b[fi]+(r1*r2)[:,None]*c[fi]
    S=np.vstack([S,P])
    ijk=np.floor((S-lo)/h).astype(int)
    surf=np.zeros(dims,bool); surf[ijk[:,0],ijk[:,1],ijk[:,2]]=True
    empty=~surf
    lab,nl=ndi.label(empty)       # 6-connectivity default
    outside=np.zeros(nl+1,bool)
    for sl in (lab[0],lab[-1],lab[:,0],lab[:,-1],lab[:,:,0],lab[:,:,-1]): outside[np.unique(sl)]=True
    outside[0]=False
    interior=empty&~outside[lab]
    return lo,dims,surf,interior

def heat_weights(P,F,bones,h=0.006,c=1.0,verbose=True,vis_skip=3.0,merge=None):
    """bones: list of (name,a,b). returns W (nV,nb)"""
    lo,dims,surf,interior=voxelize(P,F,h)
    dom=surf|interior
    idx=-np.ones(dims,np.int64); coords=np.argwhere(dom); idx[dom]=np.arange(len(coords))
    n=len(coords)
    if verbose: print('voxels dom',n,'surf',surf.sum(),'interior',interior.sum(),'dims',dims)
    centers=lo+(coords+0.5)*h
    nb=len(bones)
    # distances to every bone
    D=np.zeros((n,nb)); CP=np.zeros((n,nb,3))
    for k,(nm,a,b) in enumerate(bones):
        d,cp=seg_closest(centers,np.array(a),np.array(b)); D[:,k]=d; CP[:,k]=cp
    order=np.argsort(D,axis=1)
    K=min(6,nb)
    nearest=-np.ones(n,int); nd=np.zeros(n)
    def lookup(pts):
        ijk=np.floor((pts-lo)/h).astype(int)
        ok=((ijk>=0)&(ijk<dims)).all(1)
        r=np.zeros(len(pts),bool)
        ii=ijk[ok]; r[ok]=dom[ii[:,0],ii[:,1],ii[:,2]]
        return r
    for rank in range(K):
        todo=np.where(nearest<0)[0]
        if len(todo)==0: break
        bk=order[todo,rank]
        vis=np.ones(len(todo),bool)
        p0=centers[todo]; p1=CP[todo,bk]
        L=np.linalg.norm(p1-p0,axis=1)
        steps=int(np.ceil(L.max()/(h*0.5)))+1
        for s in range(1,steps):
            t=s/steps
            pt=p0+(p1-p0)*t
            # skip the final stretch near the bone (bone may lie slightly outside the solid)
            far=(L*(1-t))>vis_skip*h
            ok=lookup(pt)
            vis&=ok|~far
        sel=todo[vis]
        nearest[sel]=bk[vis]; nd[sel]=D[sel,bk[vis]]
    miss=nearest<0
    if verbose: print('voxels with no visible bone (fallback nearest):',miss.sum())
    nearest[miss]=order[miss,0]; nd[miss]=D[miss,order[miss,0]]
    dv=np.maximum(nd/h,0.5)
    H=c/(dv*dv)
    # graph laplacian over 6-neighbors
    rows=[];cols=[]
    for ax in range(3):
        sl_a=[slice(None)]*3; sl_b=[slice(None)]*3
        sl_a[ax]=slice(0,-1); sl_b[ax]=slice(1,None)
        ia=idx[tuple(sl_a)]; ib=idx[tuple(sl_b)]
        m=(ia>=0)&(ib>=0)
        rows.append(ia[m]);cols.append(ib[m])
    r=np.concatenate(rows);cc=np.concatenate(cols)
    A=sp.coo_matrix((np.ones(len(r)),(r,cc)),shape=(n,n)); A=A+A.T
    deg=np.asarray(A.sum(1)).ravel()
    Lm=sp.diags(deg)-A
    M=(Lm+sp.diags(H)).tocsc()
    if verbose: print('factorizing',M.shape,M.nnz)
    dinv=1.0/M.diagonal()
    Pre=LinearOperator(M.shape,matvec=lambda x:dinv*x)
    Wv=np.zeros((n,nb))
    for k in range(nb):
        rhs=np.where(nearest==k,H,0.0)
        x,info=cg(M,rhs,x0=np.where(nearest==k,1.0,0.0),M=Pre,rtol=1e-6,maxiter=3000)
        if verbose and (info!=0): print('cg not converged for bone',k,info)
        Wv[:,k]=x
    # sample at mesh vertices (trilinear over domain voxels)
    g=(P-lo)/h-0.5
    i0=np.floor(g).astype(int); f=g-i0
    Wp=np.zeros((len(P),nb)); wsum=np.zeros(len(P))
    for dx in (0,1):
        for dy in (0,1):
            for dz in (0,1):
                ii=i0+np.array([dx,dy,dz])
                w=(f[:,0] if dx else 1-f[:,0])*(f[:,1] if dy else 1-f[:,1])*(f[:,2] if dz else 1-f[:,2])
                ok=((ii>=0)&(ii<dims)).all(1)
                vid=-np.ones(len(P),np.int64)
                vid[ok]=idx[ii[ok,0],ii[ok,1],ii[ok,2]]
                m=vid>=0
                Wp[m]+=Wv[vid[m]]*w[m][:,None]; wsum[m]+=w[m]
    bad=wsum<1e-6
    if bad.any():
        # fall back to nearest domain voxel for vertices that touched no domain voxel
        from scipy.spatial import cKDTree
        t=cKDTree(centers); _,nn=t.query(P[bad]); Wp[bad]=Wv[nn]; wsum[bad]=1
    Wp/=wsum[:,None]
    if merge is not None:
        names=[b[0] for b in bones]; uniq=merge
        out=np.zeros((len(P),len(uniq)))
        for k,nm in enumerate(names): out[:,uniq.index(nm)]+=Wp[:,k]
        return out
    return Wp
