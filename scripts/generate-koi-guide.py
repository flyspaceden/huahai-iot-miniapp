#!/usr/bin/env python3
"""生成锦鲤拍照指引示意图：蓝色圆盆、盆里一条头朝上的鱼、正上方相机和向下箭头。

输出 miniprogram/koi/fish/photo/guide.png（600×400，调色板 PNG，≤ 40KB）。
放在 koi 分包里，不进 assets/ui（那边的生成脚本断言恰好 33 张）。
可重复执行：同一版本 Pillow 下输出字节相同。
用法：python scripts/generate-koi-guide.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "miniprogram" / "koi" / "fish" / "photo" / "guide.png"
W, H = 600, 400
SCALE = 3  # 先画 3 倍大再缩小，边缘平滑

BG = (245, 247, 248)        # --bg
INK = (15, 27, 35)          # --ink
BASIN_RIM = (27, 79, 140)   # --info
BASIN = (66, 133, 204)
WATER = (120, 176, 232)
FISH = (255, 255, 255)
FISH_MARK = (211, 38, 28)   # --crit，红白锦鲤的红斑
ACCENT = (14, 133, 134)     # --accent


def s(*values):
    return [v * SCALE for v in values]


def main():
    img = Image.new("RGB", (W * SCALE, H * SCALE), BG)
    d = ImageDraw.Draw(img)

    # 蓝色圆盆（俯视）：外沿 + 盆底 + 水面
    cx, cy, r = 300, 260, 128
    d.ellipse(s(cx - r, cy - r, cx + r, cy + r), fill=BASIN_RIM)
    d.ellipse(s(cx - r + 12, cy - r + 12, cx + r - 12, cy + r - 12), fill=BASIN)
    d.ellipse(s(cx - r + 26, cy - r + 26, cx + r - 26, cy + r - 26), fill=WATER)

    # 鱼：头朝上的俯视剪影（身体椭圆 + 头 + 尾鳍 + 胸鳍 + 红斑）
    fx, top, bottom = cx, 168, 330
    d.ellipse(s(fx - 30, top + 10, fx + 30, bottom - 40), fill=FISH)               # 身体
    d.ellipse(s(fx - 24, top, fx + 24, top + 50), fill=FISH)                       # 头
    d.polygon(s(fx - 34, bottom + 2, fx, bottom - 46, fx + 34, bottom + 2), fill=FISH)   # 尾鳍
    d.polygon(s(fx - 28, top + 52, fx - 62, top + 80, fx - 26, top + 78), fill=FISH)     # 左胸鳍
    d.polygon(s(fx + 28, top + 52, fx + 62, top + 80, fx + 26, top + 78), fill=FISH)     # 右胸鳍
    d.ellipse(s(fx - 16, top + 6, fx + 16, top + 34), fill=FISH_MARK)              # 头顶红斑
    d.ellipse(s(fx - 20, top + 70, fx + 14, top + 108), fill=FISH_MARK)            # 背上红斑
    d.ellipse(s(fx - 13, top + 14, fx - 7, top + 20), fill=INK)                    # 眼
    d.ellipse(s(fx + 7, top + 14, fx + 13, top + 20), fill=INK)

    # 相机（正上方）
    bx, by, bw, bh = 250, 18, 100, 62
    d.rounded_rectangle(s(bx + 30, by - 8, bx + 62, by + 6), radius=4 * SCALE, fill=INK)
    d.rounded_rectangle(s(bx, by, bx + bw, by + bh), radius=12 * SCALE, fill=INK)
    d.ellipse(s(bx + 30, by + 11, bx + 70, by + 51), fill=BG)
    d.ellipse(s(bx + 38, by + 19, bx + 62, by + 43), fill=ACCENT)

    # 向下箭头（相机 → 盆）
    ax = 300
    d.rectangle(s(ax - 5, 92, ax + 5, 122), fill=ACCENT)
    d.polygon(s(ax - 18, 120, ax + 18, 120, ax, 140), fill=ACCENT)

    img = img.resize((W, H), Image.LANCZOS)
    img = img.quantize(colors=48, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT, format="PNG", optimize=True)
    size = OUT.stat().st_size
    assert img.size == (W, H), img.size
    assert size <= 40 * 1024, f"guide.png {size} 字节，超过 40KB"
    print(f"{OUT.relative_to(ROOT)} {W}x{H} {size} bytes")


if __name__ == "__main__":
    main()
