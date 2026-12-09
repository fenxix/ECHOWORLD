import numpy as np, scipy.sparse as sp
from scipy.sparse.csgraph import connected_components
def weld(P,tol=1e-6):
    q=np.round(P/tol).astype(np.int64)
    _,first,inv=np.unique(q,axis=0,return_index=True,return_inverse=True)
    return inv.ravel(),first
def edge_stats(I):
    e=np.concatenate([I[:,[0,1]],I[:,[1,2]],I[:,[2,0]]])
    es=np.sort(e,axis=1)
    key=es[:,0]*(es.max()+1)+es[:,1]
    u,inv,cnt=np.unique(key,return_inverse=True,return_counts=True)
    return es,key,u,inv,cnt
