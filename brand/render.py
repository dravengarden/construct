"""Ray-traced Storybook Canvas mark: a self-lit 16:10 screen (lavender tint)
standing on a dark satin floor, seen from slightly above.

Physics, not painting: the floor reflection is the screen mirrored about the
floor line, weighted by Schlick Fresnel (F0 = 0.04) and blurred by floor
roughness; the floor's diffuse light comes from integrating the panel's
one-sided emission; bloom is the screen's own colour. See README.md.

usage: render.py SIZE OUT CAM_HEIGHT ROUGHNESS LIFT FOV_DEG [tint]
"""
import numpy as np, sys
from PIL import Image
N=int(sys.argv[1]); out=sys.argv[2]
cam_h=float(sys.argv[3]); rough=float(sys.argv[4]); lift=float(sys.argv[5])
rng=np.random.default_rng(1)
TINT=len(sys.argv)>7 and sys.argv[7]=='tint'
TOP=[1.0,1.0,1.0] if not TINT else [0.93,0.94,1.0]
BOT=[0.84,0.86,1.0] if not TINT else [0.66,0.58,1.0]
# Scene units: panel 1.6 x 1.0 (16:10), bottom at y=lift, centred at x=0, plane z=0, emits toward -z.
W,H=1.6,1.0; R=0.16
def panel_inside(x,y):
    x=np.abs(x); yy=y-lift-H/2; yy=np.abs(yy)
    ix=W/2-R; iy=H/2-R
    dx=np.maximum(x-ix,0); dy=np.maximum(yy-iy,0)
    return (np.abs(x)<=W/2)&(yy<=H/2)&(dx*dx+dy*dy<=R*R)
def panel_color(x,y):
    u=(x+W/2)/W; v=1-(y-lift)/H  # 0 top
    t=np.clip(0.5*(u+v),0,1)[...,None]
    top=np.array(TOP); bot=np.array(BOT)
    return (top*(1-t)+bot*t)
E=1.7  # emitted radiance (HDR)
# camera
cam=np.array([0.0,cam_h,-4.2]); target=np.array([0,lift-H*0.02,0])
fwd=target-cam; fwd/=np.linalg.norm(fwd)
right=np.cross(np.array([0,1,0]),fwd); right/=np.linalg.norm(right); up=np.cross(fwd,right)
fov=np.tan(np.radians(float(sys.argv[6]) if len(sys.argv)>6 else 22))
ys,xs=np.mgrid[0:N,0:N]
px=((xs+0.5)/N*2-1)*fov; py=(1-(ys+0.5)/N*2)*fov
dirs=fwd[None,None,:]+px[...,None]*right+py[...,None]*up
dirs/=np.linalg.norm(dirs,axis=-1,keepdims=True)
bg_top=np.array([0.028,0.03,0.05]); bg_bot=np.array([0.012,0.013,0.02])
def background(d):
    t=np.clip(d[...,1]*2.5,0,1)[...,None]
    return bg_bot*(1-t)+bg_top*t
def trace_panel(o,d):
    # hit plane z=0 from z<0 side (front face)
    with np.errstate(divide='ignore',invalid='ignore'):
        t=-o[...,2]/d[...,2]
    p=o+t[...,None]*d
    hit=(t>1e-4)&(d[...,2]>0)&panel_inside(p[...,0],p[...,1])
    return hit,t,p
# floor irradiance from panel: sample panel points
S=900
sx=rng.uniform(-W/2,W/2,S); sy=rng.uniform(lift,lift+H,S)
ok=panel_inside(sx,sy); sx,sy=sx[ok],sy[ok]
scol=panel_color(sx,sy)*E; dA=(W*H)/S
def floor_irr(fx,fz):
    # floor point (fx,0,fz), fz<0 in front; panel normal (0,0,-1); floor normal (0,1,0)
    vx=sx[None,:]-fx[:,None]; vy=sy[None,:]; vz=0-fz[:,None]
    r2=vx*vx+vy*vy+vz*vz; r=np.sqrt(r2)
    cos_f=vy/r; cos_p=np.clip(vz/r,0,None)  # panel emits toward -z => visible from fz<0
    w=cos_f*cos_p/r2*dA/np.pi
    return w@scol
floor_albedo=np.array([0.03,0.03,0.045])
img=np.zeros((N,N,3))
o=np.broadcast_to(cam,(N,N,3))
hit,tp,pp=trace_panel(o,dirs)
# floor
with np.errstate(divide='ignore',invalid='ignore'):
    tf=-cam[1]/dirs[...,1]
floorhit=(dirs[...,1]<0)&(~hit|(tf<tp))
fp=cam+tf[...,None]*dirs
img[:]=background(dirs)
img[hit]=panel_color(pp[hit][:,0],pp[hit][:,1])*E
idx=np.nonzero(floorhit)
fx=fp[...,0][idx]; fz=fp[...,2][idx]
irr=np.zeros((len(fx),3))
for i in range(0,len(fx),4000):
    irr[i:i+4000]=floor_irr(fx[i:i+4000],fz[i:i+4000])
diffuse=irr*floor_albedo*np.pi
# reflection with Fresnel (Schlick, F0=0.04) and glossy jitter
d=dirs[idx]; cosi=np.clip(-d[:,1],0,1)
F=0.04+0.96*(1-cosi)**5
refl=np.zeros((len(fx),3)); K=64
for k in range(K):
    rd=d.copy(); rd[:,1]*=-1
    rd+=rng.normal(0,rough,rd.shape); rd/=np.linalg.norm(rd,axis=1,keepdims=True)
    ro=fp[idx]+rd*1e-3
    h,t2,p2=trace_panel(ro,rd)
    c=background(rd[:,None,:])[:,0,:]
    c[h]=panel_color(p2[h][:,0],p2[h][:,1])*E
    refl+=c
refl/=K
img[idx]=diffuse*(1-F[:,None])+refl*F[:,None]
# bloom
from PIL import ImageFilter
bright=np.clip(img-1.0,0,None)
# Bloom: separable Gaussian on a downsampled float copy (large radii at full
# size are slow and PIL's 8-bit blur shows artefacts), then upsample.
def gblur(a, sigma):
    r=int(3*sigma)+1; k=np.exp(-0.5*(np.arange(-r,r+1)/sigma)**2); k/=k.sum()
    a=np.apply_along_axis(lambda v: np.convolve(np.pad(v,r,mode='edge'),k,'valid'),0,a)
    return np.apply_along_axis(lambda v: np.convolve(np.pad(v,r,mode='edge'),k,'valid'),1,a)
scale=8; n=N//scale
small=bright[:n*scale,:n*scale].reshape(n,scale,n,scale,3).mean(axis=(1,3))
small=np.stack([gblur(small[...,c],N*0.045/scale) for c in range(3)],axis=-1)
bl=np.repeat(np.repeat(small,scale,axis=0),scale,axis=1)
bl=np.asarray(Image.fromarray(np.clip(bl/ (bl.max()+1e-9)*255,0,255).astype(np.uint8)).resize((N,N),Image.BILINEAR),dtype=float)/255*bl.max()
img=img+bl*0.55*np.array([0.85,0.88,1.0])
# tone map
img=1-np.exp(-img*0.9)
img=np.clip(img,0,1)**(1/2.2)
Image.fromarray((img*255).astype(np.uint8)).save(out)
