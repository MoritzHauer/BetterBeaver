"""Builds apps/web/src/fonts/manrope-ng.woff2: Manrope's missing Ң and ң.

No Manrope release has the letter (checked up to 4.504), so Kyrgyz words drew
it from whatever font the phone falls back to. Each glyph is Manrope's own Н/н
with the foot of its own Ц/ц, at every weight: the points below are copied
from those outlines, with their weight deltas. Manrope is under the SIL Open
Font License, which allows a modified copy; the notices stay in the file.

    pip install fonttools brotli && python3 scripts/build-ng-font.py
"""

from array import array
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import ttProgram
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphCoordinates
from fontTools.ttLib.tables.TupleVariation import TupleVariation

FONTS = Path(__file__).parent.parent / "apps/web/src/fonts"

# Codepoint -> (advance, its change at full weight, outline), and the outline
# as (point at the lightest weight, its change at the heaviest).
GLYPHS = {
    0x04A3: (1242, 110, [
        ((140, 0), (-2, 0)), ((140, 1080), (-2, 0)),
        ((224, 1080), (186, 0)), ((224, 582), (186, 86)),
        ((916, 582), (-62, 86)), ((916, 1080), (-62, 0)),
        ((1000, 1080), (126, 0)), ((1000, 84), (126, 156)),
        ((1222, 84), (110, 156)), ((1222, -160), (110, -80)),
        ((1138, -160), (-78, -80)), ((1138, 0), (-78, 0)),
        ((916, 0), (-62, 0)), ((916, 498), (-62, -84)),
        ((224, 498), (186, -84)), ((224, 0), (186, 0)),
    ]),
    0x04A2: (1348, 162, [
        ((140, 0), (0, 0)), ((140, 1440), (0, 0)),
        ((224, 1440), (188, 0)), ((224, 762), (188, 86)),
        ((1096, 762), (-40, 86)), ((1096, 1440), (-40, 0)),
        ((1180, 1440), (148, 0)), ((1180, 84), (148, 156)),
        ((1328, 84), (162, 156)), ((1328, -160), (162, -80)),
        ((1244, -160), (-26, -80)), ((1244, 0), (-26, 0)),
        ((1096, 0), (-40, 0)), ((1096, 678), (-40, -84)),
        ((224, 678), (188, -84)), ((224, 0), (188, 0)),
    ]),
}

font = TTFont(FONTS / "manrope-cyrillic.woff2", recalcTimestamp=False)
for tag in font.keys():  # Load everything before the glyph count changes.
    font[tag] if tag != "GlyphOrder" else None

for codepoint, (advance, advance_delta, outline) in GLYPHS.items():
    name = f"uni{codepoint:04X}"
    glyph = Glyph()
    glyph.numberOfContours = 1
    glyph.coordinates = GlyphCoordinates([point for point, _ in outline])
    glyph.flags = array("B", [1] * len(outline))
    glyph.endPtsOfContours = [len(outline) - 1]
    glyph.program = ttProgram.Program()
    glyph.program.fromBytecode(b"")
    font.setGlyphOrder([*font.getGlyphOrder(), name])
    font["glyf"].glyphs[name] = glyph
    glyph.recalcBounds(font["glyf"])
    font["hmtx"][name] = (advance, outline[0][0][0])
    deltas = [delta for _, delta in outline]
    phantom = [(0, 0), (advance_delta, 0), (0, 0), (0, 0)]
    font["gvar"].variations[name] = [
        TupleVariation({"wght": (0.0, 1.0, 1.0)}, deltas + phantom)
    ]
    for table in font["cmap"].tables:
        table.cmap[codepoint] = name
del font["HVAR"]  # Optional, and it does not know the new glyphs.

options = subset.Options()
options.layout_features = []
options.name_IDs = ["*"]
subsetter = subset.Subsetter(options)
subsetter.populate(unicodes=list(GLYPHS))
subsetter.subset(font)
font.flavor = "woff2"
font.save(FONTS / "manrope-ng.woff2")
