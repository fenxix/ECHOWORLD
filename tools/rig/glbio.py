import struct, json, numpy as np, io
from PIL import Image
def load_glb(path):
    f=open(path,'rb').read()
    off=12; chunks=[]
    while off<len(f):
        cl,ct=struct.unpack('<II',f[off:off+8]); off+=8
        chunks.append(f[off:off+cl]); off+=cl
    j=json.loads(chunks[0]); bin_=chunks[1]
    return j,bin_
CT={5120:np.int8,5121:np.uint8,5122:np.int16,5123:np.uint16,5125:np.uint32,5126:np.float32}
NC={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
def accessor(j,bin_,i):
    a=j['accessors'][i]; bv=j['bufferViews'][a['bufferView']]
    dt=CT[a['componentType']]; n=NC[a['type']]
    off=bv.get('byteOffset',0)+a.get('byteOffset',0)
    stride=bv.get('byteStride')
    if stride and stride!=dt().itemsize*n:
        raw=np.frombuffer(bin_,dtype=np.uint8,count=stride*a['count'],offset=off).reshape(a['count'],stride)
        arr=raw[:,:dt().itemsize*n].copy().view(dt).reshape(a['count'],n)
    else:
        arr=np.frombuffer(bin_,dtype=dt,count=a['count']*n,offset=off).reshape(a['count'],n)
    return arr if n>1 else arr[:,0]
def image(j,bin_,i):
    bv=j['bufferViews'][j['images'][i]['bufferView']]
    return Image.open(io.BytesIO(bin_[bv.get('byteOffset',0):bv.get('byteOffset',0)+bv['byteLength']]))
