"""Оформление индивидуальной пояснительной записки и приложений."""
from io import BytesIO
from pathlib import Path
from subprocess import check_output

import qrcode
from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH as Align, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parent
SRC = ROOT / 'src'
NAME = 'Пояснительная записка'
TITLE = 'Проектирование и реализация реляционной базы данных медицинской информационной системы амбулаторного приёма'


def tag(name, /, **attrs):
    elem = OxmlElement('w:' + name)
    for key, value in attrs.items():
        elem.set(qn('w:' + key), str(value))
    return elem


def style_font(style, size, bold=False):
    f = style.font
    f.name = 'Times New Roman'
    f.size = Pt(size)
    f.bold = bold
    f.color.rgb = RGBColor(0, 0, 0)
    fonts = style.element.get_or_add_rPr().rFonts
    for key in ('asciiTheme', 'hAnsiTheme', 'eastAsiaTheme', 'cstheme'):
        fonts.attrib.pop(qn('w:' + key), None)


def field(p, code, cached):
    p.add_run()._r.append(tag('fldChar', fldCharType='begin'))
    instr = tag('instrText')
    instr.text = ' ' + code + ' '
    p.add_run()._r.append(instr)
    p.add_run()._r.append(tag('fldChar', fldCharType='separate'))
    value = p.add_run(str(cached))
    p.add_run()._r.append(tag('fldChar', fldCharType='end'))
    return value


class Report:
    def __init__(self):
        self.doc = d = Document()
        d.core_properties.author = 'Закревский Владислав Анатольевич'
        d.core_properties.title = TITLE
        d.core_properties.subject = 'Курсовая работа по дисциплине «Базы данных». МАИ, 2026'
        d.core_properties.comments = ''
        section = d.sections[0]
        section.page_width, section.page_height = Mm(210), Mm(297)
        section.top_margin = section.bottom_margin = Mm(20)
        section.left_margin, section.right_margin = Mm(30), Mm(15)
        section.footer_distance = Mm(10)
        section.different_first_page_header_footer = True
        normal = d.styles['Normal']
        style_font(normal, 13)
        normal.element.get_or_add_rPr().append(tag('lang', val='ru-RU'))
        f = normal.paragraph_format
        f.line_spacing = 1.5
        f.space_after = f.space_before = Pt(0)
        f.widow_control = True
        for i in [1, 2]:
            st = d.styles[f'Heading {i}']
            style_font(st, 14 if i == 1 else 13, True)
            st.paragraph_format.space_before = Pt(0)
            st.paragraph_format.space_after = Pt(10 if i == 1 else 6)
            st.paragraph_format.line_spacing = 1.15
        footer = section.footer.paragraphs[0]
        footer.style = normal
        footer.alignment = Align.CENTER
        field(footer, 'PAGE', 1)
        self.titles = []
        self.page_fields = []
        self.fig_count = self.table_count = 0
        self.page = False

    def new(self):
        self.page = True

    def p(self, message='', *, align=Align.JUSTIFY, indent=12.5, size=None,
          before=0, after=0, spacing=1.5, bold=False, keep=False, font=None):
        para = self.doc.add_paragraph()
        para.alignment = align
        fmt = para.paragraph_format
        fmt.page_break_before = self.page
        self.page = False
        fmt.first_line_indent = Mm(indent)
        fmt.space_before, fmt.space_after = Pt(before), Pt(after)
        fmt.line_spacing, fmt.keep_with_next = spacing, keep
        if message:
            r = para.add_run(message)
            if size:
                r.font.size = Pt(size)
            if font:
                r.font.name = font
            r.bold = bold
        return para

    def center(self, message, **kwargs):
        return self.p(message, align=Align.CENTER, indent=0, **kwargs)

    def heading(self, title, *, sub=False, caption=None):
        index = len(self.titles) + 1
        self.titles.append((index, title, sub))
        p = self.doc.add_paragraph(style='Heading 2' if sub else 'Heading 1')
        p.paragraph_format.page_break_before = not sub or self.page
        self.page = False
        p._p.append(tag('bookmarkStart', id=index, name=f'part{index}'))
        if title[0].isdigit():
            p.paragraph_format.first_line_indent = Mm(12.5)
            p.alignment = Align.LEFT
        else:
            p.alignment = Align.CENTER
        p.add_run(caption or title)
        p._p.append(tag('bookmarkEnd', id=index))

    def app(self, letter, title):
        self.heading(f'Приложение {letter}. {title}', caption=f'ПРИЛОЖЕНИЕ {letter}\n(справочное)\n{title}')

    def contents(self):
        # Insert after the abstract, when the list and hierarchy are known.
        for index, title, sub in self.titles:
            row = self.p(align=Align.LEFT, indent=5 if sub else 0, spacing=1.1)
            row.paragraph_format.tab_stops.add_tab_stop(Mm(163), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
            link = tag('hyperlink', anchor=f'part{index}')
            r = row.add_run(title if not title.isupper() else title.capitalize())
            r.font.size = Pt(12)
            link.append(r._r)
            row._p.append(link)
            row.add_run('\t')
            page = field(row, f'PAGEREF part{index} \\h', index)
            page.font.size = Pt(12)
            self.page_fields.append(page)
            self.toc._p.addnext(row._p)
            self.toc = row

    def table(self, rows, widths, *, size=11, together=False):
        assert sum(widths) == 165 and not self.page, rows[0]
        self.table_count += 1
        t = self.doc.add_table(rows=0, cols=len(widths))
        t.autofit = False
        for col, width in zip(t.columns, widths):
            col.width = Mm(width)
        borders = tag('tblBorders')
        for side in ['top', 'bottom', 'left', 'right', 'insideH', 'insideV']:
            borders.append(tag(side, val='single', sz=4, color='73828C'))
        t._tbl.tblPr.append(borders)
        for i, data in enumerate(rows):
            assert len(data) == len(widths), data
            row = t.add_row()
            row._tr.get_or_add_trPr().append(tag('cantSplit'))
            if not i:
                row._tr.get_or_add_trPr().append(tag('tblHeader'))
            for cell, value, width in zip(row.cells, data, widths):
                cell.width = Mm(width)
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
                if not i:
                    cell._tc.get_or_add_tcPr().append(tag('shd', fill='E4EDF2'))
                p = cell.paragraphs[0]
                p.alignment = Align.LEFT
                f = p.paragraph_format
                f.space_before = f.space_after = Pt(2 if size >= 11 else 1.5)
                if together:
                    f.keep_with_next = i < len(rows) - 1
                f.line_spacing = 1.05
                p.add_run(str(value)).font.size = Pt(size)

    def caption(self, title):
        self.p(title, align=Align.LEFT, indent=0, size=12, spacing=1.1, before=6, after=5, keep=True)

    def link_table(self, items):
        self.table_count += 1
        table = self.doc.add_table(rows=0, cols=2)
        table.autofit = False
        table.columns[0].width, table.columns[1].width = Mm(133), Mm(32)
        borders = tag('tblBorders')
        for side in ('top', 'insideH', 'bottom'):
            borders.append(tag(side, val='single', sz=4, color='73828C'))
        table._tbl.tblPr.append(borders)
        for title, url, note in items:
            row = table.add_row()
            row._tr.get_or_add_trPr().append(tag('cantSplit'))
            text, image = row.cells
            text.width, image.width = Mm(133), Mm(32)
            for cell in row.cells:
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            p = text.paragraphs[0]
            p.paragraph_format.line_spacing = 1.1
            p.add_run(title + '\n').font.size = Pt(13)
            link = tag('hyperlink')
            link.set(qn('r:id'), p.part.relate_to(url, RT.HYPERLINK, is_external=True))
            label = p.add_run(url)
            label.font.size, label.underline = Pt(11), True
            label.font.color.rgb = RGBColor.from_string('124962')
            link.append(label._r)
            p._p.append(link)
            p.add_run('\n' + note).font.size = Pt(12)
            qr = BytesIO()
            qrcode.make(url, border=4, box_size=10).save(qr, format='PNG')
            qr.seek(0)
            p = image.paragraphs[0]
            p.alignment = Align.CENTER
            p.paragraph_format.line_spacing = 1.
            shape = p.add_run().add_picture(qr, width=Mm(26))
            shape._inline.docPr.set('descr', f'QR-код: {title}')

    def fig(self, file, label, title, height=191, width=158):
        file = SRC / file
        data = check_output(['rsvg-convert', '--background-color=white', '--width=2350', str(file)])
        img = Image.open(BytesIO(data)).convert('RGB')
        bounds = ImageChops.difference(img, Image.new('RGB', img.size, 'white')).getbbox()
        if not bounds:
            raise ValueError(f'Пустая схема: {file}')
        img = img.crop(bounds)
        data = BytesIO()
        img.save(data, format='PNG')
        data.seek(0)
        w, h = img.size
        p = self.center('', spacing=1., before=4, after=5, keep=True)
        shape = p.add_run().add_picture(data, width=Mm(min(width, height * w / h)))
        shape._inline.docPr.set('descr', title)
        self.center(f'Рисунок {label} — {title}', size=12, spacing=1.15, after=9)
        self.fig_count += 1
