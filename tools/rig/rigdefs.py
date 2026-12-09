import numpy as np
from skeleton import J
END={'HeadTop','HandEnd_L','HandEnd_R','ToeEnd_L','ToeEnd_R','CloakSideEnd_L','CloakSideEnd_R','CloakBackEnd'}
def children(n): return [k for k,v in J.items() if v['parent']==n]
MAIN_CHILD={'Hips':'Spine','Spine':'Chest','Chest':'Neck','Neck':'Head','Head':'HeadTop'}
for s in 'LR':
    MAIN_CHILD.update({f'Shoulder_{s}':f'UpperArm_{s}',f'UpperArm_{s}':f'LowerArm_{s}',f'LowerArm_{s}':f'Hand_{s}',f'Hand_{s}':f'HandEnd_{s}',
        f'UpperLeg_{s}':f'LowerLeg_{s}',f'LowerLeg_{s}':f'Foot_{s}',f'Foot_{s}':f'Toe_{s}',f'Toe_{s}':f'ToeEnd_{s}',
        f'CloakSide_{s}':f'CloakSide2_{s}',f'CloakSide2_{s}':f'CloakSideEnd_{s}'})
MAIN_CHILD.update({'CloakBack1':'CloakBack2','CloakBack2':'CloakBack3','CloakBack3':'CloakBackEnd'})
SKIN=[n for n in J if n not in END]            # joints that get skin influence (ordering = glTF joint order)
def bones():
    return [(n,J[n]['pos'],J[MAIN_CHILD[n]]['pos']) for n in SKIN]

XC=-0.02
# extra "virtual" segments (torso width) -> same bone name, used only for weight computation
EXTRA=[
 ('Hips',(XC-0.11,0.30,0.06),(XC+0.11,0.30,0.06)),
 ('Hips',(XC-0.10,0.335,0.07),(XC+0.10,0.335,0.07)),
 ('Spine',(XC-0.10,0.385,0.065),(XC+0.10,0.385,0.065)),
 ('Chest',(XC-0.11,0.455,0.055),(XC+0.11,0.455,0.055)),
 ('Chest',(XC-0.10,0.50,0.05),(XC+0.10,0.50,0.05)),
]
def bones_ext():
    return bones()+[(n,np.array(a),np.array(b)) for n,a,b in EXTRA]
