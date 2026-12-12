# /// script
# requires-python = ">=3.10"
# dependencies = ["python-docx==1.2.0", "pillow==11.3.0", "pymupdf==1.26.7", "qrcode==8.2"]
# ///
"""Сборка DOCX и PDF из исходников, без шаблона и без сетевых обращений."""
import os
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf

import appendices
from layout import Align, NAME, ROOT, SRC, TITLE, Report


def front(r):
    r.center('МИНИСТЕРСТВО НАУКИ И ВЫСШЕГО ОБРАЗОВАНИЯ\nРОССИЙСКОЙ ФЕДЕРАЦИИ', size=13, spacing=1.15, after=11)
    r.center('Федеральное государственное бюджетное образовательное учреждение высшего образования', size=12, spacing=1.15)
    r.center('«Московский авиационный институт\n(национальный исследовательский университет)»', size=14, spacing=1.15, after=12)
    r.center('Институт № 8 «Компьютерные науки»', size=13)
    r.center('КУРСОВАЯ РАБОТА', size=16, before=85, bold=True)
    r.center('по дисциплине «Базы данных»', size=14)
    r.center(TITLE.upper(), size=14, before=16, spacing=1.2, bold=True)
    r.center('Индивидуальная пояснительная записка', size=14, before=12)
    r.p('Выполнил студент группы М8О-301БВ-24\nЗакревский Владислав Анатольевич', align=Align.RIGHT, before=68, indent=0)
    r.center('Москва, 2026', before=100)
    r.new()
    r.center('РЕФЕРАТ', size=14, bold=True, after=12)
    summary = r.p().add_run()
    r.p('БАЗА ДАННЫХ, POSTGRESQL, АМБУЛАТОРНЫЙ ПРИЁМ, РАСПИСАНИЕ, ОГРАНИЧЕНИЯ ЦЕЛОСТНОСТИ, ТРАНЗАКЦИЯ, КОНКУРЕНТНЫЙ ДОСТУП, ИНДЕКС, ПЛАН ЗАПРОСА', align=Align.LEFT, before=12, after=12)
    for paragraph in [
        'Объект разработки — информационная система амбулаторной клиники. Цель работы — согласовать данные о расписании, фактических посещениях и выданных документах при параллельной работе пациентов и сотрудников.',
        'Построена реляционная модель в PostgreSQL 17. Интервалы занятости защищены ограничениями исключения. Для исправления клинических документов сохраняются редакции. Проверены успешное завершение составных операций и откат при отказе аудита.',
        'В испытании на двух соединениях удалось предотвратить двойное бронирование. На наборе из 100 000 записей сопоставлены планы четырёх запросов до и после применения индексов. Дополнительно измерены затраты на пакетную вставку и перенос записей.',
        'Результаты предназначены для учебного моделирования работы клиники. Испытания проведены на синтетических данных. Для промышленного применения потребовалась бы отдельная проверка требований к обработке медицинской информации.',
        'Записка оформлена с учётом требований ГОСТ 7.32–2017 [10].',
    ]:
        r.p(paragraph)
    r.new()
    r.toc = r.center('СОДЕРЖАНИЕ', size=14, bold=True, after=10)
    return summary


# Widths of the columns of the eleven numbered tables, in millimetres.
WIDTHS = {1: [38, 21, 106], 2: [36, 46, 83], 3: [32, 38, 95], 4: [45, 37, 83],
          5: [41, 47, 77], 6: [40, 60, 65], 7: [16, 62, 87], 8: [37, 128], 11: [42, 56, 67]}


def body(r, source):
    references = False
    for block in (SRC / source).read_text(encoding='utf-8').strip().split('\n\n'):
        if block.startswith('# '):
            references = block.startswith('# СПИСОК')
            r.heading(block[2:])
        elif block.startswith('## '):
            r.heading(block[3:], sub=True)
        elif block == '---':
            r.new()
        elif block.startswith('Таблица '):
            title, *lines = block.splitlines()
            r.caption(title)
            if lines[0].startswith('{{'):
                appendices.measurements(r, lines[0].strip('{}'))
            else:
                r.table([[v.strip() for v in x.strip('|').split('|')] for x in lines], WIDTHS[int(title.split()[1])])
        elif references:
            r.p(block, size=12, align=Align.LEFT, spacing=1.5)
        else:
            r.p(block, before=6 if r.doc._element.body[-2].tag.endswith('}tbl') else 0)


def export(docx):
    executable = os.getenv('SOFFICE') or shutil.which('soffice') or '/Applications/LibreOffice.app/Contents/MacOS/soffice'
    profile = (docx.parent / 'profile').as_uri()
    subprocess.run([executable, '-env:UserInstallation=' + profile, '--headless', '--convert-to',
                    'pdf:writer_pdf_Export:{"UseLosslessCompression":{"type":"boolean","value":"true"}}',
                    '--outdir', str(docx.parent), str(docx)], check=True)


def build():
    r = Report()
    summary = front(r)
    for source in ['database.md', 'server.md', 'results.md']:
        body(r, source)
    first_app = len(r.titles)
    appendices.schema(r)
    appendices.architecture(r)
    appendices.queries(r)
    appendices.experiment(r)
    appendices.demonstration(r)
    appendices.contribution(r)
    r.contents()
    with TemporaryDirectory(dir=ROOT) as folder:
        docx = Path(folder) / (NAME + '.docx')
        pdf = docx.with_suffix('.pdf')
        total = 0
        for _ in range(3):
            summary.text = (f'Пояснительная записка: {total} с., {r.fig_count} рис., {r.table_count} табл., '
                            f'10 источников, {len(r.titles) - first_app} приложений.')
            r.doc.save(docx)
            pdf.unlink(missing_ok=True)
            export(docx)
            with pymupdf.open(pdf) as rendered:
                pages = [entry[2] for entry in rendered.get_toc()]
                if len(pages) != len(r.titles):
                    raise ValueError(f'Число заголовков: {len(r.titles)}; в PDF: {rendered.get_toc()}')
                if total == len(rendered) and pages == [int(run.text) for run in r.page_fields]:
                    break
                total = len(rendered)
                for run, page in zip(r.page_fields, pages):
                    run.text = str(page)
        else:
            raise ValueError('Оглавление не совпало с разбивкой на страницы')
        print(summary.text, 'До приложений:', pages[first_app] - 1)
        docx.replace(ROOT / docx.name)
        pdf.replace(ROOT / pdf.name)


if __name__ == '__main__':
    build()
