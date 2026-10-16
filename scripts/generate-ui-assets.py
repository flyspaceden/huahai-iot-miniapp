"""Generate the miniapp's local line icons; uses Pillow from the backend documents extra."""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / 'miniprogram/assets/ui'
OUT.mkdir(parents=True, exist_ok=True)
S = 4

def icon(name, color):
    image = Image.new('RGBA', (48*S, 48*S))
    draw = ImageDraw.Draw(image)
    def line(points, width=2.5, fill=color):
        draw.line([(int(x*S), int(y*S)) for x,y in points], fill=fill, width=int(width*S), joint='curve')
    def box(bounds, radius=3):
        draw.rounded_rectangle(tuple(int(v*S) for v in bounds), radius=int(radius*S), outline=color, width=10)
    def oval(bounds, fill=None):
        draw.ellipse(tuple(int(v*S) for v in bounds), fill=fill, outline=color, width=10)
    if name=='leaf':
        draw.arc((9*S,5*S,42*S,39*S), 160, 354, fill=color, width=10)
        draw.arc((4*S,7*S,38*S,41*S), -20, 160, fill=color, width=10)
        line([(10,40),(32,17)]); line([(20,29),(19,20)]); line([(25,24),(33,24)])
    elif name=='camera':
        box((5,13,43,39),5); line([(12,13),(17,7),(29,7),(34,13)])
        oval((17,20,31,34)); oval((35,18,37,20),color)
    elif name=='pond':
        oval((5,10,43,28)); draw.arc((5*S,15*S,43*S,37*S),0,180,fill=color,width=10)
        line([(5,19),(5,26)]);line([(43,19),(43,26)]);line([(14,22),(20,19),(26,22),(32,19)])
    elif name=='sensor':
        line([(24,24),(24,40)]);line([(16,40),(32,40)]);oval((20,17,28,25))
        draw.arc((12*S,9*S,36*S,33*S),205,335,fill=color,width=10)
        draw.arc((5*S,2*S,43*S,40*S),205,335,fill=color,width=10)
    elif name=='alert':
        line([(24,6),(44,40),(4,40),(24,6)]);line([(24,18),(24,28)]);oval((23,33,25,35),color)
    elif name=='feed':
        line([(11,14),(37,14),(40,40),(8,40),(11,14)]);line([(15,7),(33,7),(31,14),(17,14),(15,7)])
        line([(24,23),(24,34)]);line([(24,30),(18,25)]);line([(24,27),(30,22)])
    elif name=='batch':
        box((5,6,19,18));box((29,30,43,42));line([(12,18),(12,36),(29,36)]);line([(20,12),(36,12),(36,28)]);line([(32,24),(36,28),(40,24)])
    elif name=='record':
        box((9,7,39,43),4);box((17,4,31,11),2);line([(16,21),(32,21)]);line([(16,28),(32,28)]);line([(16,35),(26,35)])
    elif name=='folder':
        line([(5,15),(5,9),(19,9),(24,14),(41,14),(43,40),(5,40),(5,15)]);line([(6,21),(42,21)])
    elif name=='calendar':
        box((6,9,42,42),4);line([(6,19),(42,19)]);line([(16,5),(16,14)]);line([(32,5),(32,14)])
        for x,y in [(16,27),(25,27),(33,27),(16,35),(25,35)]: oval((x-1,y-1,x+1,y+1),color)
    elif name=='company':
        box((8,7,31,42),2);box((31,21,42,42),2)
        for y in [15,23,31]: line([(15,y),(23,y)])
        line([(17,42),(17,36),(23,36),(23,42)])
    elif name=='user':
        oval((16,5,32,21));draw.arc((8*S,26*S,40*S,50*S),180,360,fill=color,width=10);line([(8,38),(8,42),(40,42),(40,38)])
    elif name=='sync':
        draw.arc((7*S,7*S,41*S,41*S),205,375,fill=color,width=10)
        draw.arc((7*S,7*S,41*S,41*S),25,195,fill=color,width=10)
        line([(9,14),(7,24),(16,22)]);line([(32,26),(41,24),(39,34)])
    elif name=='arrow': line([(17,11),(30,24),(17,37)])
    elif name=='check': oval((5,5,43,43));line([(14,24),(21,31),(34,17)])
    elif name=='search': oval((7,6,33,32));line([(29,29),(42,42)])
    return image.resize((96,96), Image.Resampling.LANCZOS)

for name in ['leaf','sensor','alert','camera','feed','batch','record','folder','calendar','company','user','sync','arrow','check','search','pond']:
    for suffix,color in [('', '#19764F'),('-white','#FFFFFF')]:
        icon(name,color).save(OUT/(name+suffix+'.png'), optimize=True)

art = Image.new('RGBA',(880,500)); d=ImageDraw.Draw(art)
for i in range(6):
    y=190+i*48
    d.arc((-150,y,1100,y+440),195,345, fill=(151,198,141,100),width=4)
for x in [190,330,470,610,750]:
    d.line([(x,500),(x-120,280),(x-130,230)],fill=(151,198,141,85),width=3)
d.line([(590,180),(590,95),(710,95),(710,180)],fill=(120,205,209,180),width=4)
d.line([(590,128),(530,128),(530,230)],fill=(120,205,209,180),width=4)
for x,y in [(590,180),(710,180),(530,230)]:
    d.ellipse((x-10,y-10,x+10,y+10),fill=(195,236,206,255))
    d.ellipse((x-19,y-19,x+19,y+19),outline=(195,236,206,100),width=3)
d.arc((568,20,612,64),205,335,fill=(255,255,255,210),width=4)
d.arc((550,2,630,82),205,335,fill=(255,255,255,155),width=4)
art.save(OUT/'farm-network.png',optimize=True)
assert len(list(OUT.glob('*.png'))) == 33
print('Generated 32 local icons and 1 field-network illustration')
