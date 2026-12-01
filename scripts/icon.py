from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / 'assets'
SIZE = 256
WINDOWS_SIZES = (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)
WHITE = '#FFFCF5'
INDIGO = '#5244AF'
MINT = '#ABF2DB'


def tile(round_tile=False, inset=10):
    canvas = Image.new('RGBA', (SIZE, SIZE))
    mask = Image.new('L', canvas.size)
    shape = ImageDraw.Draw(mask)
    bounds = (inset, inset, 255 - inset, 255 - inset)
    if round_tile:
        shape.ellipse(bounds, fill=255)
    else:
        shape.rounded_rectangle(bounds, radius=56, fill=255)

    field = Image.new('RGBA', canvas.size)
    gradient = ImageDraw.Draw(field)
    for y in range(SIZE):
        weight = y / 255
        pixel = tuple(round(a + (b - a) * weight) for a, b in zip((112, 90, 216), (58, 50, 152)))
        gradient.line((0, y, 255, y), fill=(*pixel, 255))
    canvas.paste(field, mask=mask)
    return canvas


def page(draw, x, y, width, height):
    fold = round(width * .30)
    right, bottom = x + width, y + height
    draw.rounded_rectangle((x + 5, y + 6, right + 5, bottom + 6), radius=17, fill='#41358F')
    draw.rounded_rectangle((x, y, right, bottom), radius=17, fill=WHITE)
    draw.polygon(((right - fold, y), (right, y), (right, y + fold)), fill='#6B56CE')
    draw.polygon(((right - fold, y), (right, y + fold), (right - fold, y + fold)), fill='#D7CDFB')
    for index, fraction in enumerate((.62, .43)):
        left = x + round(width * .17)
        top = y + round(height * .39) + index * round(height * .19)
        draw.rounded_rectangle((left, top, left + round(width * fraction), top + 11), radius=6, fill=INDIGO)


def badge(draw, color):
    draw.ellipse((135, 132, 232, 229), fill='#433496')
    draw.ellipse((141, 138, 226, 223), fill=color)


def draw_app():
    image = tile()
    draw = ImageDraw.Draw(image)
    page(draw, 63, 45, 129, 161)
    draw.line(((132, 177), (145, 190), (171, 162)), fill='#007D6E', width=11, joint='curve')
    return image


def draw_setup():
    image = tile()
    draw = ImageDraw.Draw(image)
    page(draw, 53, 42, 120, 150)
    badge(draw, MINT)
    draw.line((184, 155, 184, 189), fill='#0C534B', width=9)
    draw.line(((169, 176), (184, 192), (199, 176)), fill='#0C534B', width=9, joint='curve')
    draw.rounded_rectangle((163, 198, 205, 205), radius=3, fill='#0C534B')
    return image


def draw_tray():
    image = tile(inset=2)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((59, 43, 196, 210), radius=21, fill=WHITE)
    draw.rounded_rectangle((83, 84, 170, 101), radius=8, fill=INDIGO)
    draw.rounded_rectangle((83, 125, 146, 142), radius=8, fill=INDIGO)
    draw.ellipse((148, 151, 184, 187), fill='#008074')
    return image


def draw_floating():
    image = tile(round_tile=True, inset=4)
    draw = ImageDraw.Draw(image)
    draw.ellipse((6, 6, 249, 249), outline='#9D8AF0', width=4)
    page(draw, 64, 48, 112, 142)
    draw.line(((135, 182), (185, 131)), fill=MINT, width=25)
    draw.line(((136, 173), (135, 182), (144, 181)), fill=MINT, width=9, joint='curve')
    draw.ellipse((176, 119, 199, 142), fill=MINT)
    return image


def draw_reminder():
    image = tile()
    draw = ImageDraw.Draw(image)
    page(draw, 53, 42, 120, 150)
    badge(draw, '#FFE5A6')
    ink = '#653832'
    draw.rounded_rectangle((169, 157, 198, 188), radius=14, fill=ink)
    draw.polygon(((170, 173), (197, 173), (205, 192), (162, 192)), fill=ink)
    draw.ellipse((179, 194, 189, 204), fill=ink)
    return image


def loading_animation(setup):
    frames = []
    for active in range(3):
        frame = Image.new('RGB', (256, 180), '#F8F6FF')
        mark = setup.resize((106, 106), Image.Resampling.LANCZOS)
        frame.paste(mark, (75, 21), mark)
        draw = ImageDraw.Draw(frame)
        for index in range(3):
            left = 104 + 20 * index
            draw.ellipse((left, 143, left + 8, 151), fill=INDIGO if index == active else '#D7CDFB')
        frames.append(frame)
    frames[0].save(OUT / 'setup-loading.gif', save_all=True, append_images=frames[1:], duration=210, loop=0)


for name, draw_icon in (
    ('icon', draw_app), ('setup', draw_setup), ('tray', draw_tray),
    ('floating', draw_floating), ('reminder', draw_reminder),
):
    image = draw_icon()
    if name in ('icon', 'floating', 'reminder'):
        image.save(OUT / f'{name}.png')
    if name in ('icon', 'setup', 'tray'):
        image.save(OUT / f'{name}.ico', sizes=[(size, size) for size in WINDOWS_SIZES])
    if name == 'setup':
        loading_animation(image)
