from pathlib import Path
from PIL import Image
import hashlib,io,json
root=Path(__file__).resolve().parents[1]
def sha(data):return hashlib.sha256(data).hexdigest()
src=root/'art/bedroom-poses/source/classic-whale-fin-fold.webp'
g=json.loads(src.with_suffix('.json').read_bytes())
model=json.loads((root/'src/client/bedroomSeated.generated.json').read_bytes())['models']['jingyuniang-base']['quarter'];body=root/'public'/model['src'][1:]
assert sha(body.read_bytes())==g['sourceSha256']==model['sha256'] and sha(src.read_bytes())==g['patchSha256']
base=Image.open(body).convert('RGBA');fold=Image.open(src).convert('RGBA');x,y,pw,ph=g['patch'];w,h=model['cell']
for i in range(model['count']):
 base.paste(fold.crop((i*pw,0,(i+1)*pw,ph)),(i*w+x,y))
stream=io.BytesIO();base.save(stream,format='WEBP',lossless=True,method=5,exact=True);b=stream.getvalue();digest=sha(b)
rel='luma-office/luma-plugin-art/bedroom-seat-fit/classic-jingyuniang-base-quarter.'+digest[:12]+'.webp'
for loc in ['public','art/release-assets']:
 dest=root/loc/rel;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(b)
idx=root/'src/client/bedroomClassicWhaleSeat.generated.json';idx.write_text(json.dumps({'src':'/'+rel,'sha256':digest,'source':model['src'],'patch':g['patch']},indent=2)+'\n',encoding='utf8')
m=root/'lib/asset-manifest.json';rows=json.loads(m.read_bytes());old=[v['path'] for v in rows if v['path'].startswith('luma-office/luma-plugin-art/bedroom-seat-fit/classic-jingyuniang-base-quarter.')]
m.write_text(json.dumps([v for v in rows if v['path'] not in old]+[{'path':rel,'bytes':len(b),'sha256':digest}],ensure_ascii=False,indent=2)+'\n',encoding='utf8')
for prior in set(old)-{rel}:
 for loc in ['public','art/release-assets']:(root/loc/prior).unlink(missing_ok=True)
print(rel)
