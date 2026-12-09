import numpy as np
def load_simp(path, P0):
    b=open(path,'rb').read()
    nf=np.frombuffer(b[:4],np.int32)[0]
    F=np.frombuffer(b[4:4+nf*12],np.int32).reshape(nf,3).copy()
    UV=np.frombuffer(b[4+nf*12:4+nf*12+nf*24],np.float32).reshape(nf,3,2).astype(np.float64)
    used=np.unique(F); remap=-np.ones(len(P0),int); remap[used]=np.arange(len(used))
    return P0[used], remap[F], UV, used   # positions, faces, corner uv, original welded ids
