from PIL import Image, ImageDraw
from pathlib import Path

out = Path(__file__).resolve().parent.parent / 'assets'
s = 512
image = Image.new('RGBA', (s, s))
mask = Image.new('L', (s, s))
ImageDraw.Draw(mask).rounded_rectangle((20, 20, 492, 492), radius=122, fill=255)
field = Image.new('RGBA', (s, s))
draw = ImageDraw.Draw(field)
for y in range(s):
    t = y / (s - 1)
    draw.line((0, y, s, y), fill=(int(104-42*t), int(118-40*t), int(254-12*t), 255))
image.paste(field, mask=mask)
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((139, 103, 358, 416), radius=38, fill='#F9FAFF')
draw.rounded_rectangle((177, 181, 317, 202), radius=10, fill='#8190FB')
draw.rounded_rectangle((177, 232, 285, 253), radius=10, fill='#A0ABFF')
draw.rounded_rectangle((177, 283, 248, 304), radius=10, fill='#BBC3FF')
draw.polygon(((270, 416), (358, 328), (358, 377), (351, 399), (328, 416)), fill='#CCD3FF')
draw.rounded_rectangle((270, 328, 358, 416), radius=15, fill='#CCD3FF')
draw.polygon(((271, 416), (358, 329), (358, 381), (349, 401), (326, 416)), fill='#596AF2')
image = image.resize((256, 256), Image.Resampling.LANCZOS)
image.save(out / 'icon.png')
image.save(out / 'icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])