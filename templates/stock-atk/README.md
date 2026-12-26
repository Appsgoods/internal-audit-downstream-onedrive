# Template Kontrol Stock ATK

File Excel kontrol stok ATK (Alat Tulis Kantoran) untuk internal audit.

## Sheet DASHBOARD
- Ringkasan stok: Total Jenis Barang, Habis, Menipis, Aman
- Rekap peminta: Yuda, Handrofo, Hendrik, Anniy, Trisnawan
- Daftar Perlu Dibeli: Barang yang butuh perhatian terhadap stok minimal

## Sheet MASTER
- Data 70 barang dengan kolom: No, Merk, Nama Barang, Master Data, UoM, Stok Awal, Stok Minimum, Status, Saran Beli
- Ubah Stok Minimum sesuai aturan (0 untuk alat/alarm, 20 untuk stok 50+, 5 untuk stok 20-49, dsb.)
- Status otomatis: HABIS (stok habis), MENIPIS (stok kurang dari minimum), AMAN (stok cukup)

## Sheet TRANSAKSI
- Catat barang masuk dan keluar
- 19 transaksi lama sudah termigrasi
- Dropdown: Jenis (MASUK/KELUAR), Peminta (Yuda/Handrofo/Hendrik/Anniy/Trisnawan)
- Formula: Saldo Awal + Total Masuk - Total Keluar = Saldo Akhir
