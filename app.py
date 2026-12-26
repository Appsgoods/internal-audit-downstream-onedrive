#!/usr/bin/env python3
"""Stock ATK Monitoring Web Application"""

import openpyxl
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from collections import defaultdict
from flask import Flask, render_template, send_file, jsonify, request
from flask_cors import CORS
import io
import json

app = Flask(__name__)
CORS(app)

# ============================================================
# Load data from generated Excel file
# ============================================================

EXCEL_PATH = "/home/yudatriutomo6/STOCK_ATK_Control.xlsx"

def compute_stok_min(stok_awal, no):
    """Compute Stok Minimum based on the same logic as the Excel file."""
    if no in [13, 14, 15, 16, 17, 18, 57, 65]:
        return 0
    elif stok_awal >= 50:
        return 20
    elif stok_awal >= 20:
        return 5
    elif stok_awal >= 10:
        return 3
    else:
        return 2

def compute_status_and_saldo(stok_awal, total_masuk, total_keluar, no):
    """Compute status and saran beli based on the same logic as the Excel file."""
    saldo = stok_awal + total_masuk - total_keluar
    stok_min = compute_stok_min(stok_awal, no)
    
    if saldo <= 0:
        status = "HABIS"
    elif saldo <= stok_min:
        status = "MENIPIS"
    else:
        status = "AMAN"
    
    # Saran Beli: IF(Status=AMAN, 0, MAX(Stok Minimum*2-Saldo, 1))
    if status == "AMAN":
        saran_beli = 0
    else:
        saran_beli = max(stok_min * 2 - saldo, 1)
    
    return saldo, status, stok_min, saran_beli

def load_data():
    """Load and parse the Excel file data into memory."""
    wb = openpyxl.load_workbook(EXCEL_PATH, data_only=True)
    
    # --- Load MASTER data ---
    ws_master = wb['MASTER']
    master_data = {}  # No -> dict
    
    for row in ws_master.iter_rows(min_row=2, max_row=ws_master.max_row, values_only=True):
        no = row[0]
        if no is None:
            continue
        no = int(no)
        merk = row[1] or ""
        nama = row[2] or ""
        master_data_val = row[3] or ""
        uom = row[4] or ""
        stok_awal = row[5] or 0
        stok_min = row[9] or 0
        status = row[10] or ""
        saran_beli = row[11] or 0
        
        master_data[int(no)] = {
            'no': no,
            'merk': str(merk).replace('\xa0', '-').strip() if merk else "-",
            'nama': str(nama).strip() if nama else "",
            'master_data': str(master_data_val).replace('\xa0', '-').strip() if master_data_val else "- | -",
            'uom': str(uom).strip() if uom else "Pcs",
            'stok_awal': int(stok_awal) if stok_awal is not None else 0,
            'stok_min': int(stok_min) if stok_min is not None else 0,
            'status': str(status).strip() if status else "",
            'saran_beli': int(saran_beli) if isinstance(saran_beli, (int, float)) else 0,
        }
    
    # --- Load TRANSAKSI data ---
    ws_trans = wb['TRANSAKSI']
    trans_data = []
    
    for row in ws_trans.iter_rows(min_row=2, max_row=ws_trans.max_row, values_only=True):
        tangga = row[0]
        barang = row[1]
        no_barang = row[2]
        jenis = row[3]
        qty = row[4]
        uom_trans = row[5]
        peminta = row[6]
        keterangan = row[7]
        saldo_setelah = row[8]
        
        # Skip empty rows
        if tangga is None and barang is None:
            continue
        
        trans_data.append({
            'tanggal': str(tangga) if tangga else "",
            'barang': str(barang).strip() if barang else "",
            'no_barang': str(no_barang).strip() if no_barang else "",
            'jenis': str(jenis).strip() if jenis else "",
            'qty': int(qty) if qty is not None and str(qty).isdigit() else 0,
            'uom': str(uom_trans).strip() if uom_trans else "Pcs",
            'peminta': str(peminta).strip() if peminta else "",
            'keterangan': str(keterangan).strip() if keterangan else "",
            'saldo_setelah': int(saldo_setelah) if saldo_setelah is not None else 0,
        })
    
    # --- Compute dashboard summary ---
    total_jenis_barang = len(master_data)
    
    # Aggregate transactions per item for saldo calculation
    total_masuk_per_item = defaultdict(int)
    total_keluar_per_item = defaultdict(int)
    
    for trans in trans_data:
        # Find item by no_barang
        if trans['no_barang'] and trans['no_barang'].isdigit():
            no = int(trans['no_barang'])
            total_masuk_per_item[no] += trans['qty'] if trans['jenis'] == 'MASUK' else 0
            total_keluar_per_item[no] += trans['qty'] if trans['jenis'] == 'KELUAR' else 0
    
    # Count statuses
    habis_count = 0
    menipis_count = 0
    aman_count = 0
    
    for no in range(1, 71):
        if no in master_data:
            md = master_data[no]
            saldo, status, stok_min, saran_beli = compute_status_and_saldo(
                md['stok_awal'], 
                total_masuk_per_item.get(no, 0), 
                total_keluar_per_item.get(no, 0), 
                no
            )
            if status == "HABIS":
                habis_count += 1
            elif status == "MENIPIS":
                menipis_count += 1
            else:
                aman_count += 1
    
    # Rekap per peminta
    peminta_data = defaultdict(lambda: {'count': 0, 'total_qty_keluar': 0})
    for trans in trans_data:
        if trans['jenis'] == 'KELUAR' and trans['peminta']:
            peminta_data[trans['peminta']]['count'] += 1
            peminta_data[trans['peminta']]['total_qty_keluar'] += trans['qty']
    
    # Default peminta list
    default_peminat = ["Yuda", "Handrofo", "Hendrik", "Anniy", "Trisnawan"]
    rekap_peminta = []
    for p in default_peminat:
        data = peminta_data.get(p, {'count': 0, 'total_qty_keluar': 0})
        rekap_peminta.append({
            'peminta': p,
            'count': data['count'],
            'total_qty_keluar': data['total_qty_keluar']
        })
    
    wb.close()
    
    return {
        'master_data': master_data,
        'trans_data': trans_data,
        'total_jenis_barang': total_jenis_barang,
        'habis_count': habis_count,
        'menipis_count': menipis_count,
        'aman_count': aman_count,
        'rekap_peminta': rekap_peminta,
    }

# Load data at startup
data = load_data()

# ============================================================
# API Endpoints
# ============================================================

@app.route('/api/master')
def api_master():
    """Return master data (70 items)."""
    result = []
    for no in sorted(data['master_data'].keys()):
        item = data['master_data'][no]
        result.append({
            'no': item['no'],
            'merk': item['merk'],
            'nama': item['nama'],
            'master_data': item['master_data'],
            'uom': item['uom'],
            'stok_awal': item['stok_awal'],
            'stok_min': item['stok_min'],
            'status': item['status'],
            'saran_beli': item['saran_beli'],
        })
    return jsonify(result)

@app.route('/api/transaksi')
def api_transaksi():
    """Return transaction data (19 transactions)."""
    result = []
    for trans in data['trans_data']:
        result.append({
            'tanggal': trans['tanggal'],
            'barang': trans['barang'],
            'no_barang': trans['no_barang'],
            'jenis': trans['jenis'],
            'qty': trans['qty'],
            'uom': trans['uom'],
            'peminta': trans['peminta'],
            'keterangan': trans['keterangan'],
            'saldo_setelah': trans['saldo_setelah'],
        })
    return jsonify(result)

@app.route('/api/dashboard')
def api_dashboard():
    """Return dashboard summary."""
    return jsonify({
        'total_jenis_barang': data['total_jenis_barang'],
        'habis_count': data['habis_count'],
        'menipis_count': data['menipis_count'],
        'aman_count': data['aman_count'],
        'rekap_peminta': data['rekap_peminta'],
    })

@app.route('/download')
def download():
    """Serve the Excel file for download."""
    return send_file(
        EXCEL_PATH,
        mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        as_attachment=True,
        download_name='STOCK_ATK_Control.xlsx'
    )

# ============================================================
# Routes
# ============================================================

@app.route('/')
def home():
    """Home page with download button."""
    return render_template('home.html')

@app.route('/dashboard')
def dashboard():
    """Dashboard page."""
    return render_template('dashboard.html', 
                           total_jenis_barang=data['total_jenis_barang'],
                           habis_count=data['habis_count'],
                           menipis_count=data['menipis_count'],
                           aman_count=data['aman_count'],
                           rekap_peminta=data['rekap_peminta'],
                           master_data=data['master_data'],
                           trans_data=data['trans_data'])

@app.route('/transaksi')
def transaksi():
    """Transaksi page."""
    return render_template('transaksi.html', trans_data=data['trans_data'])

@app.route('/about')
def about():
    """About page."""
    return render_template('about.html')

# ============================================================
# Error handlers
# ============================================================

@app.errorhandler(404)
def not_found(e):
    return jsonify({'error': 'Not found'}), 404

@app.errorhandler(500)
def internal_error(e):
    return jsonify({'error': 'Internal server error'}), 500

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000, debug=True)