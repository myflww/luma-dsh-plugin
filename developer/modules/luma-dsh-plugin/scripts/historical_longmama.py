"""Build the silver-winged original Dragon Mother from her dedicated painted cels."""
import importlib.util
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
ART=ROOT/'art/desktop-performances/historical-longmama'
PET=ROOT/'native-desktop/pet-art'
KEY='longmama-base'
WIDTH,HEIGHT,SOLE=384,336,300


def panels(path, columns):
    image=np.array(Image.open(path).convert('RGBA'))
    height,width=image.shape[:2]
    count,labels,stats,centres=cv2.connectedComponentsWithStats(np.uint8(image[:,:,3]>95))
    principal=sorted(range(1,count),key=lambda i:stats[i,4],reverse=True)[:columns*2]
    principal.sort(key=lambda i:centres[i,1])
    subjects=sorted(principal[:columns],key=lambda i:centres[i,0])+sorted(principal[columns:],key=lambda i:centres[i,0])
    ink=np.isin(labels,subjects)
    _,owners=cv2.distanceTransformWithLabels(np.uint8(~ink),cv2.DIST_L2,5,labelType=cv2.DIST_LABEL_CCOMP)
    result=[]
    for i in subjects:
        owner=owners[labels==i][0]
        near=cv2.distanceTransform(np.uint8(labels!=i),cv2.DIST_L2,3)
        mask=np.uint8((labels>0)&(owners==owner)&(near<stats[i,3]*.17))
        rgba=image.copy()
        rgba[:,:,3]*=cv2.dilate(mask,np.ones((9,9),np.uint8))
        cel=Image.fromarray(rgba)
        result.append(cel.crop(cel.getchannel('A').point(lambda a:255 if a>=12 else 0).getbbox()))
    return result


def fitted(image, height, sole=SOLE):
    """Place original pixels by sole/contact, at the measured standing face scale."""
    scale=min(height/image.height,(WIDTH-8)/image.width)
    size=tuple(round(dim*scale) for dim in image.size)
    cell=Image.new('RGBA',(WIDTH,HEIGHT))
    cell.paste(image.resize(size,Image.Resampling.LANCZOS),(WIDTH//2-size[0]//2,sole-size[1]))
    return cell


def supported_edge(image):
    alpha=np.asarray(image.getchannel('A'))
    contact=np.flatnonzero((alpha>140).sum(axis=1)>max(3,image.width*.04))
    return image.crop((0,0,image.width,int(contact[-1])+1))


def build():
    daily=panels(ART/'daily.png',3)
    keys=panels(ART/'actions.png',4)
    for name,im in zip(('greet','drowsy','lunch','ledge','bottom',''),daily):
        folder=PET/name
        folder.mkdir(exist_ok=True)
        if name in ('bottom','ledge'):im=supported_edge(im)
        im.save(folder/(KEY+'.png'),compress_level=8)
    spec=importlib.util.spec_from_file_location('idle_keys',Path(__file__).with_name('prepare-idle-gestures.py'))
    gesture=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gesture)
    heights=[253,252,200,113]
    frames=[fitted(im,h) for im,h in zip(daily,heights)]
    # Preserve each two-key action's relative head drop and planted sole.
    median=np.median([im.height for i,im in enumerate(keys) if i!=3])
    posed=[fitted(im,round(255*im.height/median)) for im in keys]
    for i in (0,2,4):
        a,b=[gesture.premultiply(v) for v in posed[i:i+2]]
        frames.extend([posed[i],gesture.straight(gesture.ease_towards(a,b,.52,[192,300])),
                       posed[i+1],gesture.straight(gesture.ease_towards(b,a,.48,[192,300]))])
    sheet=Image.new('RGBA',(4*WIDTH,4*HEIGHT))
    for i,frame in enumerate(frames):
        sheet.paste(frame,(i%4*WIDTH,i//4*HEIGHT))
    sheet.save(PET/'performance'/(KEY+'.png'),compress_level=8)
    ends=Image.new('RGBA',(2*WIDTH,HEIGHT))
    for i,pic in enumerate(posed[6:]):ends.paste(pic,(i*WIDTH,0))
    ends.save(ROOT/'art/actor-poses-keys/idle-gestures'/(KEY+'.png'),compress_level=8)


if __name__=='__main__':
    build()
