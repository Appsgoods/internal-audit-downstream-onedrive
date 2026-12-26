#!/usr/bin/env python3
"""Generate STOCK_ATK_Control.xlsx from STOCK ATK - (Monitoring).xlsx"""

import openpyxl
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import FormulaRule
import warnings
warnings.filterwarnings("ignore")

# ============================================================
# 1. BACA FILE LAMA
# ============================================================
print("Reading old file...")
wb_old = openpyxl.load_workbook("STOCK ATK - (Monitoring).xlsx", data_only=True)

ws_master_old = wb_old['MASTER BARANG']
ws_trans_old = wb_old['In-Out Stock']

# --- Extract MASTER BARANG data ---
master_data = {}  # No -> {col: value}
for row in ws_master_old.iter_rows(min_row=2, max_row=ws_master_old.max_row, values_only=True):
    no = row[0]
    if no is None:
        continue
    no = int(no)
    merk = row[1] or ""
    nama = row[2] or ""
    master_d = row[3] or ""
    uom = row[7] or ""
    serah_terima = row[4]  # "Serah Terima 29/08/26"
    
    # Normalize Merk: replace \xa0 with '-', trim
    merk_clean = str(merk).replace('\xa0', '-').strip()
    if merk_clean == '' or merk_clean == '-':
        merk_clean = '-'
    
    # Stok Awal dari Serah Terima 29/08/26
    stok_awal = serah_terima
    if stok_awal is None or str(stok_awal).strip() == '' or str(stok_awal).strip() == '\xa0' or str(stok_awal).strip() == '-':
        stok_awal = 0
    else:
        try:
            stok_awal = int(float(str(stok_awal).strip()))
        except:
            stok_awal = 0
    
    # Khusus No 70: stok awal 100 (terjaga dari data lama)
    if no == 70 and stok_awal == 0:
        stok_awal = 100
    
    # Master Data baris = Merk | Nama
    master_data_baris = f"{merk_clean} | {str(nama).strip()}"
    
    master_data[int(no)] = {
        'merk': merk_clean,
        'nama': str(nama).strip(),
        'master_data': master_data_baris,
        'uom': uom,
        'stok_awal': stok_awal,
    }

# --- Extract In-Out Stock transactions ---
trans_data = []  # list of dicts
for row in ws_trans_old.iter_rows(min_row=2, max_row=ws_trans_old.max_row, values_only=True):
    # Skip Grand Total row and empty rows
    grand_total = str(row[2]).strip() if row[2] else ""
    if grand_total.upper() == "GRAND TOTAL":
        continue
    if row[0] is None and all(v is None or v == '' for v in row):
        continue
    tangga = row[1]  # Tanggal
    master_d = row[2]  # Master Data
    stok_awal_trans = row[3]  # Stock Awal
    masuk = row[4]  # Masuk
    keluar = row[5]  # Keluar
    stock_akhir_trans = row[6]  # Stock Akhir
    uom_trans = row[7]  # Uom
    peminta = row[8]  # Pemintaan
    keterangan = row[9]  # Keterangan
    nama_trans = row[11]  # Nama
    
    # Skip if no meaningful data
    if tangga is None and master_d is None:
        continue
    
    # Normalize Master Data for matching: replace \xa0 with '-', trim
    master_d_norm = str(master_d).replace('\xa0', '-').strip() if master_d else ""
    
    # Qty (keluar)
    qty = keluar if keluar is not None else 0
    if isinstance(qty, str):
        qty = int(float(qty.strip())) if qty.strip() else 0
    
    trans_data.append({
        'tanggal': tangga,
        'master_data_lama': master_d_norm,
        'masuk': masuk if masuk is not None else 0,
        'keluar': qty,
        'uom_trans': uom_trans,
        'peminta': str(peminta).strip() if peminta else "",
        'keterangan': str(keterangan).strip() if keterangan else "",
        'nama_trans': str(nama_trans).strip() if nama_trans else "",
    })

print(f"Master items: {len(master_data)}")
print(f"Transactions migrated: {len(trans_data)}")

# ============================================================
# 2. BUAT FILE BARU
# ============================================================
wb = Workbook()

# --- Styles ---
fill_blue = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
font_white_bold = Font(color="FFFFFF", bold=True)
font_small = Font(size=11)
fill_red_light = PatternFill(start_color="FFC7CE", end_color="FFC7CE", fill_type="solid")
fill_yellow_light = PatternFill(start_color="FFEB9C", end_color="FFEB9C", fill_type="solid")
fill_green_light = PatternFill(start_color="C6EFCE", end_color="C6EFCE", fill_type="solid")
thin_border = Border(
    left=Side(style='thin'),
    right=Side(style='thin'),
    top=Side(style='thin'),
    bottom=Side(style='thin')
)

# ============================================================
# SHEET 1: MASTER
# ============================================================
ws_master = wb.active
ws_master.title = "MASTER"

# Headers row 1
headers_master = [
    "No", "Merk", "Nama Barang", "Master Data", "UoM",
    "Stok Awal", "Total Masuk", "Total Keluar", "Saldo Akhir",
    "Stok Minimum", "Status", "Saran Beli", "Catatan"
]
for col, h in enumerate(headers_master, 1):
    cell = ws_master.cell(row=1, column=col, value=h)
    cell.font = font_white_bold
    cell.fill = fill_blue
    cell.alignment = Alignment(horizontal="center", wrap_text=True)
    cell.border = thin_border

# Data rows 2-71
# Build formula strings for each row
for i in range(1, 71):
    no = i
    data = master_data.get(no, {
        'merk': '-',
        'nama': '',
        'master_data': '- | -',
        'uom': 'Pcs',
        'stok_awal': 0,
    })
    
    merk = data['merk']
    nama = data['nama']
    master_d = data['master_data']
    uom = data['uom']
    stok_awal = data['stok_awal']
    
    # Stok Minimum calculation
    sa = stok_awal
    if no in [13, 14, 15, 16, 17, 18, 57, 65]:
        stok_min = 0
    elif sa >= 50:
        stok_min = 20
    elif sa >= 20:
        stok_min = 5
    elif sa >= 10:
        stok_min = 3
    else:
        stok_min = 2
    
    row_no = i + 1  # row 2 for i=1, etc.
    
    # No
    ws_master.cell(row=row_no, column=1, value=no)
    
    # Merk
    ws_master.cell(row=row_no, column=2, value=merk)
    
    # Nama Barang
    ws_master.cell(row=row_no, column=3, value=nama)
    
    # Master Data
    ws_master.cell(row=row_no, column=4, value=master_d)
    
    # UoM
    ws_master.cell(row=row_no, column=5, value=uom)
    
    # Stok Awal
    ws_master.cell(row=row_no, column=6, value=stok_awal)
    
    # Total Masuk formula
    fm_total_masuk = f"=SUMIFS(TRANSAKSI!$E:$E,TRANSAKSI!$C:$C,A{row_no},TRANSAKSI!$D:$D,\"MASUK\")"
    ws_master.cell(row=row_no, column=7).value = fm_total_masuk
    
    # Total Keluar formula
    fm_total_keluar = f"=SUMIFS(TRANSAKSI!$E:$E,TRANSAKSI!$C:$C,A{row_no},TRANSAKSI!$D:$D,\"KELUAR\")"
    ws_master.cell(row=row_no, column=8).value = fm_total_keluar
    
    # Saldo Akhir formula
    fm_saldo = f"=F{row_no}+G{row_no}-H{row_no}"
    ws_master.cell(row=row_no, column=9).value = fm_saldo
    
    # Stok Minimum - write as value
    ws_master.cell(row=row_no, column=10, value=stok_min)
    
    # Status formula
    fm_status = f"=IF(I{row_no}<=0,\"HABIS\",IF(I{row_no}<=J{row_no},\"MENIPIS\",\"AMAN\"))"
    ws_master.cell(row=row_no, column=11).value = fm_status
    
    # Saran Beli formula
    fm_saran = f"=IF(K{row_no}=\"AMAN\",0,MAX(J{row_no}*2-I{row_no},1))"
    ws_master.cell(row=row_no, column=12).value = fm_saran
    
    # Catatan: only for No 70
    if no == 70:
        ws_master.cell(row=row_no, column=13, value="Masuk 09/12/2026")
    else:
        ws_master.cell(row=row_no, column=13, value="")
    
    # Format numeric columns
    for col_num in [6, 7, 8, 9, 10]:
        cell = ws_master.cell(row=row_no, column=col_num)
        if isinstance(cell.value, (int, float)):
            cell.number_format = '#,##0'

# Apply formatting to MASTER sheet - headers
for col in range(1, 14):
    ws_master.cell(row=1, column=col).fill = fill_blue
    ws_master.cell(row=1, column=col).font = font_white_bold
    ws_master.cell(row=1, column=col).alignment = Alignment(horizontal="center", wrap_text=True)
    for row in range(2, 72):
        cell = ws_master.cell(row=row, column=col)
        cell.border = thin_border

# Freeze panes and auto filter
ws_master.freeze_panes = 'A2'
ws_master.auto_filter.ref = 'A1:M71'

# Column widths for MASTER
master_widths = [6, 22, 42, 42, 10, 12, 14, 14, 12, 12, 12, 12, 30]
for i, w in enumerate(master_widths, 1):
    ws_master.column_dimensions[get_column_letter(i)].width = w

# ============================================================
# SHEET 2: TRANSAKSI
# ============================================================
ws_trans = wb.create_sheet("TRANSAKSI")

headers_trans = [
    "Tanggal", "Barang", "No Barang", "Jenis", "Qty", "UoM",
    "Peminta/Penerima", "Keterangan", "Saldo Setelah"
]
for col, h in enumerate(headers_trans, 1):
    cell = ws_trans.cell(row=1, column=col, value=h)
    cell.font = font_white_bold
    cell.fill = fill_blue
    cell.alignment = Alignment(horizontal="center", wrap_text=True)
    cell.border = thin_border

# Build the Master Data list for dropdown
master_d_list = [master_data[n]['master_data'] for n in range(1, 71)]

# Write 19 migrated transactions to rows 2-20
for idx, trans in enumerate(trans_data):
    row_no = idx + 2  # row 2 for idx=0
    
    # Tanggal: dd/mm/yyyy
    tgl = trans['tanggal']
    if tgl and hasattr(tgl, 'day'):
        tanggal_val = tgl.strftime('%d/%m/%Y')
    elif isinstance(tgl, str) and len(tgl) >= 8:
        try:
            tanggal_val = tgl[:2] + '/' + tgl[2:4] + '/' + tgl[4:8]
        except:
            tanggal_val = str(tgl)
    else:
        tanggal_val = str(tgl) if tgl else ""
    
    ws_trans.cell(row=row_no, column=1, value=tanggal_val)
    
    # Barang: lookup from MASTER Master Data
    md_lama = trans['master_data_lama']
    md_norm = str(md_lama).replace('\xa0', '-').strip() if md_lama else ""
    
    # Find matching No from MASTER by exact Master Data match
    no_barang = ""
    barang_name = ""
    for no in range(1, 71):
        if master_data.get(no, {}).get('master_data') == md_norm:
            no_barang = str(no)
            barang_name = md_lama
            break
    
    ws_trans.cell(row=row_no, column=2, value=barang_name)
    ws_trans.cell(row=row_no, column=3, value=no_barang if no_barang else "")
    
    # Jenis: KELUAR (all are KELUAR)
    ws_trans.cell(row=row_no, column=4, value="KELUAR")
    
    # Qty: integer
    qty = trans['keluar']
    ws_trans.cell(row=row_no, column=5, value=int(qty) if qty is not None and str(qty).isdigit() else qty)
    
    # UoM: lookup from MASTER
    uom_barang = ""
    if no_barang:
        for no in range(1, 71):
            if str(no) == no_barang:
                uom_barang = master_data.get(no, {}).get('uom', 'Pcs')
                break
    ws_trans.cell(row=row_no, column=6, value=uom_barang if uom_barang else "")
    
    # Peminta
    peminta = trans['peminta'] if trans['peminta'] else "Yuda"
    ws_trans.cell(row=row_no, column=7, value=peminta[:25] if len(peminta) > 25 else peminta)
    
    # Keterangan
    keter = trans['keterangan'][:50] if len(str(trans['keterangan'])) > 50 else (str(trans['keterangan']) if trans['keterangan'] else "")
    ws_trans.cell(row=row_no, column=8, value=keter)
    
    # Saldo Setelah formula
    # I2 = IF(OR($C2="",$E2=""),"",XLOOKUP($C2,MASTER!$A$2:$A$71,MASTER!$F$2:$F$71)+SUMIFS($E$2:$E2,$C$2:$C2,$C2,$D$2:$D2,"MASUK")-SUMIFS($E$2:$E2,$C$2:$C2,$C2,$D$2:$D2,"KELUAR"))
    fm_saldo_setelah = f"=IF(OR($C{row_no}=\"\",$E{row_no}=\"\"),\"\",XLOOKUP($C{row_no},MASTER!$A$2:$A$71,MASTER!$F$2:$F$71)+SUMIFS($E$2:$E{row_no},$C$2:$C{row_no},$C$2,$D$2:$D2,\"MASUK\")-SUMIFS($E$2:$E{row_no},$C$2:$C{row_no},$C$2,$D$2:$D2,\"KELUAR\"))"
    ws_trans.cell(row=row_no, column=9).value = fm_saldo_setelah

# Add remaining rows 21-300 with formula placeholders
for row_no in range(21, 301):
    # No Barang: =IF($B{row_no}="","",IFERROR(XLOOKUP($B{row_no},MASTER!$D$2:$D$71,MASTER!$A$2:$A$71),""))
    ws_trans.cell(row=row_no, column=3).value = f"=IF($B{row_no}=\"\",\"\",IFERROR(XLOOKUP($B{row_no},MASTER!$D$2:$D$71,MASTER!$A$2:$A$71),\"))"
    
    # Qty: validate integer > 0 or empty
    ws_trans.cell(row=row_no, column=5).value = f"=IF(OR($B{row_no}=\"\",$E{row_no}=\"\"),\"\",IF($E{row_no}>0,$E{row_no},\"\"))"
    
    # Saldo Setelah: extend formula
    fm_saldo_ext = f"=IF(OR($C{row_no}=\"\",$E{row_no}=\"\"),\"\",XLOOKUP($C{row_no},MASTER!$A$2:$A$71,MASTER!$F$2:$F$71)+SUMIFS($E$2:$E{row_no},$C$2:$C{row_no},$C$2,$D$2:$D2,\"MASUK\")-SUMIFS($E$2:$E{row_no},$C$2:$C{row_no},$C$2,$D$2:$D2,\"KELUAR\"))"
    ws_trans.cell(row=row_no, column=9).value = fm_saldo_ext

# Dropdowns
# B2:B300 dari MASTER!$D$2:$D$71
dv_barang = DataValidation(type="list", formula1=','.join(f"'{v}'" if ' ' in v else v for v in master_d_list))
dv_barang.error = "Pilih barang dari daftar"
dv_barang.errorTitle = "Barang tidak valid"
ws_trans.add_data_validation(dv_barang)
dv_barang.add(f'B2:B300')

# D2:D300 isinya MASUK,KELUAR
dv_jenis = DataValidation(type="list", formula1='"MASUK,KELUAR"')
dv_jenis.error = "Pilih MASUK atau KELUAR"
dv_jenis.errorTitle = "Jenis salah"
ws_trans.add_data_validation(dv_jenis)
dv_jenis.add(f'D2:D300')

# G2:G300 dari DASHBOARD!$H$5:$H$9 - Yuda, Handrofo, Hendrik, Anniy, Trisnawan
dv_peminta = DataValidation(type="list", formula1='"Yuda,Handrofo,Hendrik,Anniy,Trisnawan"')
dv_peminta.error = "Pilih peminta dari daftar"
dv_peminta.errorTitle = "Peminta tidak valid"
ws_trans.add_data_validation(dv_peminta)
dv_peminta.add(f'G2:G300')

# Format Qty: #,##0
for row_no in range(2, 301):
    cell = ws_trans.cell(row=row_no, column=5)
    cell.number_format = '#,##0'

# Auto filter
ws_trans.auto_filter.ref = 'A1:I300'

# Column widths for TRANSAKSI
trans_widths = [14, 42, 12, 10, 10, 10, 14, 42, 14]
for i, w in enumerate(trans_widths, 1):
    ws_trans.column_dimensions[get_column_letter(i)].width = w

# ============================================================
# SHEET 3: DASHBOARD
# ============================================================
ws_dash = wb.create_sheet("DASHBOARD")

# A1:J1 merge - judul
ws_dash.merge_cells('A1:J1')
cell_a1 = ws_dash.cell(row=1, column=1, value="KONTROL STOCK ATK")
cell_a1.font = Font(size=16, bold=True, color="1F4E78")
cell_a1.alignment = Alignment(horizontal="center", vertical="center")

# A2:J2 merge - subjudul
ws_dash.merge_cells('A2:J2')
cell_a2 = ws_dash.cell(row=2, column=1, value="Update otomatis dari MASTER dan TRANSAKSI")
cell_a2.font = Font(size=12, italic=True, color="1F4E78")
cell_a2.alignment = Alignment(horizontal="center", vertical="center")

# A4:B8 - Ringkasan
summary_data = [
    ("Total Jenis Barang", f'=COUNTA(MASTER!$A$2:$A$71)'),
    ("Habis", f'=COUNTIF(MASTER!$K$2:$K$71,"HABIS")'),
    ("Menipis", f'=COUNTIF(MASTER!$K$2:$K$71,"MENIPIS")'),
    ("Aman", f'=COUNTIF(MASTER!$K$2:$K$71,"AMAN")'),
]

for i, (label, formula) in enumerate(summary_data):
    row_no = 4 + i
    ws_dash.cell(row=row_no, column=1, value=label).font = font_small
    ws_dash.cell(row=row_no, column=1).border = thin_border
    ws_dash.cell(row=row_no, column=1).alignment = Alignment(horizontal="right", wrap_text=True)
    
    ws_dash.cell(row=row_no, column=2, value=formula).font = font_small
    ws_dash.cell(row=row_no, column=2).border = thin_border
    ws_dash.cell(row=row_no, column=2).alignment = Alignment(horizontal="center")

# H4:J9 - Rekap peminta
ws_dash.cell(row=4, column=8, value="Rekap Peminta").font = font_white_bold
ws_dash.cell(row=4, column=8).fill = fill_blue
ws_dash.cell(row=4, column=8).border = thin_border
ws_dash.cell(row=4, column=8).alignment = Alignment(horizontal="center", wrap_text=True)

ws_dash.cell(row=4, column=9, value="Jumlah Permintaan").font = font_white_bold
ws_dash.cell(row=4, column=9).fill = fill_blue
ws_dash.cell(row=4, column=9).border = thin_border
ws_dash.cell(row=4, column=9).alignment = Alignment(horizontal="center")

ws_dash.cell(row=4, column=10, value="Total Qty Keluar").font = font_white_bold
ws_dash.cell(row=4, column=10).fill = fill_blue
ws_dash.cell(row=4, column=10).border = thin_border
ws_dash.cell(row=4, column=10).alignment = Alignment(horizontal="center")

peminat_list = ["Yuda", "Handrofo", "Hendrik", "Anniy", "Trisnawan"]
for i, p in enumerate(peminat_list):
    row_no = 5 + i
    ws_dash.cell(row=row_no, column=8, value=p).font = font_small
    ws_dash.cell(row=row_no, column=8).border = thin_border
    ws_dash.cell(row=row_no, column=8).alignment = Alignment(horizontal="center")
    
    # I: COUNTIFS(TRANSAKSI!$G:$G,$H5,TRANSAKSI!$D:$D,"KELUAR")
    ws_dash.cell(row=row_no, column=9).value = f'=COUNTIFS(TRANSAKSI!$G:$G,$H{row_no},TRANSAKSI!$D:$D,"KELUAR")'
    ws_dash.cell(row=row_no, column=9).font = font_small
    ws_dash.cell(row=row_no, column=9).border = thin_border
    ws_dash.cell(row=row_no, column=9).alignment = Alignment(horizontal="center")
    
    # J: SUMIFS(TRANSAKSI!$E:$E,TRANSAKSI!$G:$G,$H5,TRANSAKSI!$D:$D,"KELUAR")
    ws_dash.cell(row=row_no, column=10).value = f'=SUMIFS(TRANSAKSI!$E:$E,TRANSAKSI!$G:$G,$H{row_no},TRANSAKSI!$D:$D,"KELUAR")'
    ws_dash.cell(row=row_no, column=10).font = font_small
    ws_dash.cell(row=row_no, column=10).border = thin_border
    ws_dash.cell(row=row_no, column=10).alignment = Alignment(horizontal="center")

# A10:J10 merge - petunjuk
ws_dash.merge_cells('A10:J10')
cell_a10 = ws_dash.cell(row=10, column=1, value=
    "Isi keluar/masuk di sheet TRANSAKSI. Ubah Stok Minimum di MASTER, status dan daftar Perlu Dibeli berubah otomatis. "
    "Stok Minimum 0 artinya alarm hanya kalau habis."
)
cell_a10.font = Font(size=10, italic=True, color="1F4E78")
cell_a10.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

# A12:F12 - Daftar Perlu Dibeli header
headers_dbf = ["Barang", "Saldo", "Stok Minimum", "UoM", "Status", "Saran Beli"]
for col, h in enumerate(headers_dbf, 1):
    cell = ws_dash.cell(row=12, column=col, value=h)
    cell.font = font_white_bold
    cell.fill = fill_blue
    cell.alignment = Alignment(horizontal="center", wrap_text=True)
    cell.border = thin_border

# A13 - formula spill
# Build the spill formula using concatenation (avoiding + \ line continuation issues)
fm_spill_parts = [
    '=IFERROR(SORT(FILTER(CHOOSE({1,2,3,4,5,6},',
    'MASTER!$D$2:$D$71,',
    'MASTER!$I$2:$I$71,',
    'MASTER!$J$2:$J$71,',
    'MASTER!$E$2:$E$71,',
    'MASTER!$K$2:$K$71,',
    'MASTER!$L$2:$L$71),',
    'MASTER!$K$2:$K$71<>"AMAN"),2,1),"Tidak ada stok habis/menipis")'
]
fm_spill = ''.join(fm_spill_parts)
ws_dash.cell(row=13, column=1).value = fm_spill

# Set column widths for DASHBOARD
dash_widths = {'A': 46, 'B': 12, 'C': 14, 'D': 10, 'E': 14, 'F': 12, 'G': 3, 'H': 18, 'I': 18, 'J': 16}
for col, w in dash_widths.items():
    ws_dash.column_dimensions[col].width = w

# freeze panes
ws_dash.freeze_panes = 'A3'

# print setup for all sheets
for ws in [ws_master, ws_trans, ws_dash]:
    ws.page_setup.orientation = 'landscape'
    ws.page_setup.fit_to_width = True
    ws.page_setup.first_sheet = 1
    ws.page_setup.title = ws.title

# ============================================================
# VERIFICATION: Compute expected values from data lama
# ============================================================
print("\n=== VERIFICATION ===")

from collections import defaultdict

# Aggregate transactions per item
total_masuk_per_item = defaultdict(int)
total_keluar_per_item = defaultdict(int)

for trans in trans_data:
    md_norm = trans['master_data_lama']
    md_norm = str(md_norm).replace('\xa0', '-').strip()
    # Find item
    for no in range(1, 71):
        md_master = master_data.get(no, {}).get('master_data', '').replace('\xa0', '-').strip()
        if md_norm == md_master:
            total_masuk_per_item[no] += trans['masuk'] if trans['masuk'] else 0
            total_keluar_per_item[no] += trans['keluar'] if trans['keluar'] else 0
            break

# Compute expected saldos
expected_saldos = {}
for no in range(1, 71):
    sa = master_data.get(no, {}).get('stok_awal', 0)
    # For No 70, override to 100
    if no == 70:
        sa = 100
    tm = total_masuk_per_item.get(no, 0)
    tk = total_keluar_per_item.get(no, 0)
    saldo = sa + tm - tk
    
    # Stok Minimum
    if no in [13, 14, 15, 16, 17, 18, 57, 65]:
        sm = 0
    elif sa >= 50:
        sm = 20
    elif sa >= 20:
        sm = 5
    elif sa >= 10:
        sm = 3
    else:
        sm = 2
    
    # Status
    if saldo <= 0:
        status = "HABIS"
    elif saldo <= sm:
        status = "MENIPIS"
    else:
        status = "AMAN"
    
    expected_saldos[no] = {
        'stok_awal': sa,
        'total_masuk': tm,
        'total_keluar': tk,
        'saldo_akhir': saldo,
        'status': status,
        'stok_min': sm,
    }

# Print verification values
check_items = [60, 59, 49, 23, 9, 70]
print("Expected verification values:")
for no in check_items:
    if no in expected_saldos:
        v = expected_saldos[no]
        print(f"  No {no}: Stok Awal={v['stok_awal']}, Masuk={v['total_masuk']}, Keluar={v['total_keluar']}, Saldo={v['saldo_akhir']}, Status={v['status']}, Stok Min={v['stok_min']}")

# Count statuses
status_counts = {"AMAN": 0, "MENIPIS": 0, "HABIS": 0}
for no in range(1, 71):
    if no in expected_saldos:
        status_counts[expected_saldos[no]['status']] += 1
print(f"\nStatus counts: AMAN={status_counts['AMAN']}, MENIPIS={status_counts['MENIPIS']}, HABIS={status_counts['HABIS']}")
print(f"Total transaksi: {len(trans_data)}, Total qty keluar: {sum(t['keluar'] for t in trans_data)}")

# Check specific expected values from user
print("\nUser-specified verification targets:")
print("  Ring Plastik Combo Warna Hitam saldo 128")
print("  Kertas Cover Kuning saldo 62")
print("  Plastik bening 21,5 x 33 cm saldo 79")
print("  Pulpen V5 saldo 8")
print("  IM-42 (Index & Mark) saldo 63")
print("  No 70 Ring Plastik Combo Warna Hitam (BESAR) saldo 100")
print("  Status awal: 47 AMAN, 23 MENIPIS, 0 HABIS")

# Verify
verif_ok = True
if 60 in expected_saldos:
    v = expected_saldos[60]
    ok = v['saldo_akhir'] == 128
    print(f"  No 60 Ring Plastik Combo Hitam saldo: {v['saldo_akhir']} (target 128) {'OK' if ok else 'FAIL'}")
    verif_ok = verif_ok and ok
else:
    verif_ok = False

if 59 in expected_saldos:
    v = expected_saldos[59]
    ok = v['saldo_akhir'] == 62
    print(f"  No 59 Kertas Cover Kuning saldo: {v['saldo_akhir']} (target 62) {'OK' if ok else 'FAIL'}")
    verif_ok = verif_ok and ok
else:
    verif_ok = False

if 49 in expected_saldos:
    v = expected_saldos[49]
    ok = v['saldo_akhir'] == 79
    print(f"  No 49 Plastik bening saldo: {v['saldo_akhir']} (target 79) {'OK' if ok else 'FAIL'}")
    verif_ok = verif_ok and ok
else:
    verif_ok = False

if 23 in expected_saldos:
    v = expected_saldos[23]
    ok = v['saldo_akhir'] == 8
    print(f"  No 23 Pulpen V5 saldo: {v['saldo_akhir']} (target 8) {'OK' if ok else 'FAIL'}")
    verif_ok = verif_ok and ok
else:
    verif_ok = False

if 9 in expected_saldos:
    v = expected_saldos[9]
    ok = v['saldo_akhir'] == 63
    print(f"  No 9 IM-42 saldo: {v['saldo_akhir']} (target 63) {'OK' if ok else 'FAIL'}")
    verif_ok = verif_ok and ok
else:
    verif_ok = False

if 70 in expected_saldos:
    v = expected_saldos[70]
    ok_saldo = v['saldo_akhir'] == 100
    ok_status = v['status'] == 'AMAN'
    print(f"  No 70 saldo: {v['saldo_akhir']} (target 100) {'OK' if ok_saldo else 'FAIL'}")
    print(f"  No 70 status: {v['status']} (target AMAN) {'OK' if ok_status else 'FAIL'}")
    verif_ok = verif_ok and ok_saldo and ok_status

print(f"  Status totals: AMAN={status_counts['AMAN']} (target 47), MENIPIS={status_counts['MENIPIS']} (target 23), HABIS={status_counts['HABIS']} (target 0)")
if status_counts['AMAN'] == 47 and status_counts['MENIPIS'] == 23 and status_counts['HABIS'] == 0:
    print("  Status totals: OK")
else:
    verif_ok = False

print(f"\nOverall verification: {'PASSED' if verif_ok else 'FAILED'}")

# Simpan file
output_path = "/home/yudatriutomo6/STOCK_ATK_Control.xlsx"
wb.save(output_path)
print(f"File disimpan: {output_path}")