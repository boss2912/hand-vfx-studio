# Hand VFX Studio

เว็บแอปแสดงเอฟเฟกต์ WebGL แบบเรียลไทม์ที่ควบคุมด้วยมือผ่านกล้องเว็บแคมและ MediaPipe Hand Tracking บน GPU

---

## เอฟเฟกต์ทั้ง 10 โหมด

1. **Finger Fluid Effects (`069`)** — ของเหลวเรืองแสงตามปลายนิ้วชี้บนพื้นดำ
2. **ASCII Art (`077`)** — ภาพกล้องแปลงเป็นตัวอักษร ASCII โต้ตอบด้วยมือ
3. **Interactive Tile Puzzle (`081`)** — เลื่อนและจับสลับแผ่นภาพด้วยนิ้วมือ
4. **Tile Flip (`079`)** — พลิกแผ่นกริดตามแนวลากของปลายนิ้ว
5. **Space Distortion (`070`)** — บิดเบือนพื้นที่รอบตำแหน่งมือ
6. **Water Sphere (`078`)** — ลูกบอลน้ำหักเหแสงที่ขยับตามมือ
7. **Glass Distortion (`076`)** — แผ่นกระจกหักเหภาพแบบโต้ตอบได้
8. **Wave Distortion (`080`)** — คลื่นวงแหวนกระจายออกจากปลายนิ้ว
9. **Interactive Metaball (`073`)** — เมตาบอลโลหะเหลวที่ยืดยุบตามนิ้วมือและแรงจีบ (WebGL2)
10. **Precision Hand Tracker (`hand-tracker`)** — หน้าแบ่งครึ่งซ้าย-ขวา (ภาพกล้องเต็มระยะ + โครงมือ 21 จุดบนพื้นมืด) พร้อม One-Euro Filter, ค่า threshold/ความสว่างปรับสด, และระบบค้างเฟรมกันหลุด 160ms

---

## สิ่งที่ต้องมีก่อนติดตั้ง

- กล้องเว็บแคม (รองรับทั้งกล้องโน้ตบุ๊กและกล้อง USB ภายนอก)
- เบราว์เซอร์ที่รองรับ WebGL2 และ `MediaStreamTrackProcessor` แนะนำ **Google Chrome** หรือ **Microsoft Edge** เวอร์ชันล่าสุด

---

## การติดตั้งและเปิดใช้งาน (เลือกทำ 1 วิธี)

### 1. Windows (PowerShell)

ถ้าเครื่องยังไม่มี Git กับ Node.js ให้ติดตั้งผ่าน `winget` ก่อน จากนั้นค่อยโคลนโปรเจกต์และรันเซิร์ฟเวอร์

```powershell
# ข้าม 2 บรรทัดแรกได้ ถ้าเครื่องคุณมี Git และ Node.js (v18 ขึ้นไป) อยู่แล้ว
winget install --id Git.Git -e --source winget
winget install --id OpenJS.NodeJS.LTS -e --source winget

# โคลนโปรเจกต์และติดตั้งแพ็กเกจ
git clone https://github.com/boss2912/hand-vfx-studio.git
cd hand-vfx-studio
npm install

# เปิดใช้งานโหมดพัฒนา
npx vite --port 5173 --host 127.0.0.1
```

เปิดเบราว์เซอร์ไปที่ `http://127.0.0.1:5173/` แล้วกดอนุญาตใช้งานกล้อง

---

### 2. macOS (Terminal + Homebrew)

ติดตั้ง Git และ Node.js ผ่าน Homebrew ก่อน แล้วค่อยรันด้วยคำสั่งเดียวกับ Windows

```bash
# ติดตั้ง Homebrew ก่อนถ้ายังไม่มี: https://brew.sh
brew install git node@20

# โคลนโปรเจกต์และติดตั้งแพ็กเกจ
git clone https://github.com/boss2912/hand-vfx-studio.git
cd hand-vfx-studio
npm install

# เปิดใช้งานโหมดพัฒนา
npx vite --port 5173 --host 127.0.0.1
```

ข้อควรเช็กบน macOS: เปิดสิทธิ์กล้องให้เบราว์เซอร์ที่ **System Settings → Privacy & Security → Camera** ก่อนใช้งาน และใช้ **Google Chrome** เพราะบางเวอร์ชันของ Safari ยังไม่เปิด `MediaStreamTrackProcessor` ครบทุกฟังก์ชัน

---

### 3. Conda (แยก Environment — ใช้ได้ทั้ง Windows, macOS, Linux)

ถ้าไม่อยากลง Node.js ทับระบบหลักของเครื่อง ให้สร้าง Conda environment แยกเฉพาะโปรเจกต์นี้แทน

```bash
# สร้างและเข้า environment ที่มี Node.js 20 กับ Git
conda create -n hand-vfx -c conda-forge nodejs=20 git -y
conda activate hand-vfx

# โคลนโปรเจกต์และติดตั้งแพ็กเกจ
git clone https://github.com/boss2912/hand-vfx-studio.git
cd hand-vfx-studio
npm install

# เปิดใช้งานโหมดพัฒนา
npx vite --port 5173 --host 127.0.0.1
```

เปิดเบราว์เซอร์ไปที่ `http://127.0.0.1:5173/` (ครั้งถัดไปแค่พิมพ์ `conda activate hand-vfx` แล้วสั่ง `npx vite --port 5173 --host 127.0.0.1` ก็เปิดใช้ได้ทันที)

---

## คำสั่งอื่นๆ ของโปรเจกต์

| คำสั่ง | หน้าที่ |
|---|---|
| `npm run dev` | เปิด dev server ด้วยพอร์ตค่าเริ่มต้นของ Vite |
| `npm run build` | บิลด์ไฟล์ production ลงโฟลเดอร์ `dist/` |
| `npm run preview` | พรีวิวไฟล์ที่บิลด์ไว้ใน `dist/` |

---

## วิธีใช้งานหน้าจอ

- **โหมดเต็มจอ (เริ่มต้น):** หน้าจอแสดงเอฟเฟกต์ตรงกลางแบบเต็มกรอบโค้ง เห็นเฉพาะปุ่ม `>` ซ้ายสุดกับ `<` ขวาสุด
- **กด `>` ด้านซ้าย:** กางแถบควบคุมฝั่งซ้ายสำหรับ **เลือกธีมสีพื้นหลัง** (`Graphite` · `Titanium` · `Obsidian`) และ **สลับกล้องเว็บแคม** ไม่ว่าจะเสียบช่อง USB ไหน ระบบจะนับจำนวนกล้องและให้กด `Connect` สลับได้ทันที
- **กด `<` ด้านขวา:** กางแถบพรีวิวสดทั้ง 9 เอฟเฟกต์ กดที่การ์ดไหนจอกลางก็สลับเป็นเอฟเฟกต์นั้น

---

## โครงสร้างโค้ด (`src/`)

วางโครงสร้างแยกตามหน้าที่เพื่อให้เปิดแก้เฉพาะจุดได้โดยไม่กระทบส่วนอื่น

```text
src/
├── config/
│   ├── theme.css                  # ตัวแปรสีของทั้ง 3 ธีมและความโค้งกรอบจอ
│   ├── themes.js                  # รายชื่อธีมในปุ่มเลือกฝั่งซ้าย
│   └── vfxRegistry.js             # ลำดับและ URL ของเดโมทั้ง 9 ตัว
├── services/
│   ├── cameraService.js           # คุมฮาร์ดแวร์กล้อง, clone stream, และสลับพอร์ต USB
│   └── themeService.js            # เปลี่ยน data-theme และจำค่าใน localStorage
├── components/
│   ├── stageController.js         # โหลดและรีโหลดเดโมใน #stage-frame
│   ├── drawerController.js        # คุมการกาง/พับแถบซ้าย-ขวาด้วย GPU transform
│   ├── themePicker.js             # ปุ่มเลือกธีมสีฝั่งซ้าย
│   ├── cameraDrawer.js            # การ์ดแสดงรายการกล้องและปุ่ม Connect
│   └── vfxRail/
│       ├── vfxRail.js             # แถบพรีวิวฝั่งขวาและการคลิกสลับโหมด
│       └── previewRenderers.js    # ตัววาดเอฟเฟกต์ย่อแยกตาม id ทั้ง 9 ตัว
├── styles/
│   ├── base.css                   # รีเซ็ตและพื้นหลังหลัก
│   ├── layout.css                 # กรอบจอหลัก, แถบเลื่อน, และแถบเครดิตล่าง
│   ├── cameraDrawer.css           # สไตล์แถบฝั่งซ้าย (ธีม + การ์ดกล้อง)
│   └── vfxRail.css                # สไตล์การ์ดพรีวิวฝั่งขวา
└── main.js                        # จุดเริ่มต้นเชื่อมต่อ services กับ components
```

---

## เครดิตผู้สร้างต้นฉบับ

เอฟเฟกต์ WebGL มือโต้ตอบชุด 8 ชิ้นแรก (`069`, `077`, `081`, `079`, `070`, `078`, `076`, `080`) เป็นผลงานต้นฉบับของ **Shoya Kajita** ส่วนเอฟเฟกต์ที่ 9 (`073`) เขียนเพิ่มด้วย WebGL2 เพื่อประกอบเป็นชุด 9 ช่องตามวิดีโอสาธิต

- เว็บไซต์ผลงาน: [shoya-kajita.com](https://shoya-kajita.com/)
- GitHub: [github.com/sho1374k](https://github.com/sho1374k)
- หน้าเดโมต้นฉบับ: [dev.shoya-kajita.com/069/](https://dev.shoya-kajita.com/069/)
