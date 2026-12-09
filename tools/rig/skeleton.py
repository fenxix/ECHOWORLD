import numpy as np
XC=-0.02
def mir(p): return (2*XC-p[0],p[1],p[2])
# (name, parent, head position) ; tail implied by children / explicit tail table
J={}   # name -> dict(parent, pos)
def add(name,parent,pos): J[name]=dict(parent=parent,pos=np.array(pos,float))
add('Hips',None,(XC,0.30,0.05))
add('Spine','Hips',(XC,0.37,0.055))
add('Chest','Spine',(XC,0.45,0.05))
add('Neck','Chest',(XC,0.54,0.03))
add('Head','Neck',(XC,0.585,0.02))
add('HeadTop','Head',(XC,0.95,0.02))
LIMBS={
 'L':dict(Shoulder=(0.04,0.50,0.05),UpperArm=(0.15,0.455,0.06),LowerArm=(0.185,0.375,0.09),Hand=(0.165,0.315,0.14),HandEnd=(0.145,0.255,0.165),
          UpperLeg=(0.078,0.29,0.07),LowerLeg=(0.08,0.17,0.07),Foot=(0.062,0.055,0.065),Toe=(0.099,0.025,0.14),ToeEnd=(0.128,0.02,0.198),
          CloakSide=(0.19,0.44,0.02),CloakSide2=(0.23,0.32,-0.08),CloakSideEnd=(0.24,0.20,-0.22)),
 'R':dict(Shoulder=(-0.08,0.50,0.05),UpperArm=(-0.19,0.455,0.055),LowerArm=(-0.23,0.375,0.05),Hand=(-0.235,0.315,0.045),HandEnd=(-0.235,0.255,0.05),
          UpperLeg=(-0.125,0.29,0.06),LowerLeg=(-0.125,0.17,0.055),Foot=(-0.115,0.055,0.04),Toe=(-0.164,0.025,0.095),ToeEnd=(-0.199,0.02,0.13),
          CloakSide=mir((0.19,0.44,0.02)),CloakSide2=mir((0.23,0.32,-0.08)),CloakSideEnd=mir((0.24,0.20,-0.22))),
}
CHAIN=[('Shoulder','Chest'),('UpperArm','Shoulder'),('LowerArm','UpperArm'),('Hand','LowerArm'),('HandEnd','Hand'),
       ('UpperLeg','Hips'),('LowerLeg','UpperLeg'),('Foot','LowerLeg'),('Toe','Foot'),('ToeEnd','Toe'),
       ('CloakSide','Chest'),('CloakSide2','CloakSide'),('CloakSideEnd','CloakSide2')]
for s in ('L','R'):
    for nm,par in CHAIN:
        add(f'{nm}_{s}', par if par in ('Chest','Hips') else f'{par}_{s}', LIMBS[s][nm])
add('CloakBack1','Chest',(XC,0.47,-0.06))
add('CloakBack2','CloakBack1',(XC,0.35,-0.09))
add('CloakBack3','CloakBack2',(XC,0.24,-0.21))
add('CloakBackEnd','CloakBack3',(XC,0.15,-0.27))
