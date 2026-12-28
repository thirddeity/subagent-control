# subagent-control

Mod สำหรับ Claude Code ที่เพิ่มแผง **sub-agents** ไว้ข้างแชท และแถบสถานะไว้เหนือช่องพิมพ์ ใช้ควบคุมว่า Claude จะแตกงานให้ sub-agent ไหม และงานแต่ละแบบใช้ model ไหน

A Claude Code mod that adds a sub-agents pane: turn sub-agents on or off, pick a model and effort for each of three difficulty tiers, see quota bars and per-agent token use, and start Remote Control.

## ทำอะไรได้บ้าง

- **เปิด/ปิด sub-agents** ด้วยสวิตช์ที่หัวแผง หรือใช้ `/subagents on` / `/subagents off` ถ้าปิดไว้ Claude จะทำทุกอย่างเองใน thread หลัก
- **ระดับ task** แบ่งตามความยาก ไม่ใช่ประเภทงาน จึงใช้กับโค้ด เอกสาร งานออกแบบ หรือค้นคว้าได้ทุกระดับ แต่ละระดับเลือกโมเดลและ effort (ความลึกในการคิด) ได้ในหน้าตั้งค่า

  | ระดับ | ใช้เมื่อ | Agent type | ค่าเริ่มต้น |
  |---|---|---|---|
  | ยาก | ต้องสืบ คิดเอง หรือพลาดไม่ได้ | `subagent-control:careful` | Opus 5.6 · high |
  | ทั่วไป | task ปกติที่โจทย์ชัด | `subagent-control:standard` | Sonnet 5.6 · medium |
  | เบา | task ซ้ำ ๆ ค้นหา รันคำสั่ง | `subagent-control:light` | Haiku 5.5 · low |

  Agent ในตัวถูกจับคู่ให้อัตโนมัติ: Plan → ยาก, general-purpose → ทั่วไป, Explore → เบา ทุกระดับแก้ไฟล์ได้ งานที่ห้ามแก้ (รีวิว ค้นหา วางแผน) Claude เป็นคนสั่งไว้ใน brief
- **เริ่มเองโดยไม่ต้องสั่ง** เมื่อเปิดสวิตช์ Claude จะเลือก skill ที่ตรงกับงานและแตก sub-agent เองเมื่องานคุ้มที่จะแยก และบอกชื่อ skill ให้ sub-agent ใช้ต่อ คำถามสั้น ๆ ยังตอบเอง ส่วนงานที่ย้อนกลับยาก เช่น push ส่งข้อความ หรือลบ ยังต้องถามก่อน
- **โหมดแบ่ง task** เลือกในหน้าตั้งค่า หรือ `/subagents mode economy|normal|max` เปลี่ยนแค่วิธีที่ Claude แบ่งงาน ไม่เปลี่ยน model/effort
  - **ประหยัด:** แบ่งเฉพาะงานใหญ่ ไม่แน่ใจใช้ระดับต่ำกว่า รีวิวเบา ส่งกลับแก้ได้ 1 รอบ
  - **ปกติ** (ค่าเริ่มต้น): วางแผน แบ่งงานพร้อม brief ครบ รันงานอิสระพร้อมกัน รีวิวทุกชิ้นแบบจับผิด ส่งกลับแก้ได้ 2 รอบ
  - **เค้นสมอง:** แบ่งละเอียด ไม่แน่ใจใช้ระดับสูงกว่า งานไม่เล็กมีรีวิวอิสระระดับยากเพิ่ม รันตรวจซ้ำเองเสมอ
- **ทำงานร่วมกัน** sub-agent คุยกันเองไม่ได้ Claude ใน thread หลักเป็นตัวส่งต่อผลและแหล่งอ้างอิงจากตัวหนึ่งไปอีกตัว
- **จำกัดจำนวน** sub-agent ที่ทำงานพร้อมกันได้
- **หน้าหลัก**
  - หลอดโควตา 5 ชั่วโมง, 7 วัน และ Context บอกว่าใช้ไปกี่ % และจะรีเซ็ตในอีกเท่าไร ตัวเลขเปลี่ยนสีเมื่อใช้ไปถึง 70% และ 90%
  - token ที่ใช้ใน session นี้ แบ่งตามโมเดล (thread หลัก + sub-agents)
  - task ที่กำลังทำและ task ที่จบแล้วของ session นี้ พร้อมโมเดล เวลา และ token ที่เดินสดระหว่างทำ
  - กดที่ task เพื่อดูการทำงาน: ขั้นตอนมีเลขกำกับเรียงจากบนลงล่าง ขั้นที่กำลังทำอยู่ล่างสุด, คำตอบเมื่อจบ, คำสั่งที่ส่งให้ task และปุ่ม "งานเบื้องหลัง" ที่เปิดแผงงานเบื้องหลังของแอป อ่านใหม่ทุก 2 วินาทีจนกว่าจะจบ (task จาก Workflow ดูย้อนหลังไม่ได้หลังโหลด mod ใหม่)
  - task ที่จบแล้ว หุบหรือกางได้ และมีปุ่ม clear เอาออกจากรายการ ยอด token ของ session ไม่เปลี่ยน
  - Claude ตัวเล็กต่างกันตามระดับ (เบา = เด็กเล็ก, ทั่วไป = ใส่หมวกแก๊ป, ยาก = ใส่แว่น) เต้นเมื่อกำลังทำ ยกแขนเมื่อเสร็จ สีเทามีกากบาทเมื่อไม่สำเร็จ และเทานิ่งเมื่อไม่ทราบผล (terminal ใช้ ● ✓ ✗ ○)
- **ปุ่ม reload** (ข้างปุ่มเฟือง) ดึงโควตา 5 ชั่วโมงและ 7 วันล่าสุดของทั้งบัญชีจากแอป desktop รวมที่ใช้จาก session อื่น และอ่าน Context ใหม่ ใน terminal ใช้ตัวเลขจากคำตอบล่าสุดของ session นี้
- **หน้าตั้งค่า** (ปุ่มเฟือง) โหมดแบ่ง task, ระดับ task, จำนวนที่ทำงานพร้อมกัน, token ที่ใช้วันนี้แยกตามโมเดล (ทุก session) และเพิ่มเติม: แถบเหนือช่องพิมพ์, สีหลอดโควตา (เลือกสีสำเร็จรูป เลื่อนปรับเอง หรือพิมพ์รหัสสี), คืนค่าเริ่มต้น
- **แถบเหนือช่องพิมพ์** บอกจำนวน task ที่กำลังทำ และมีปุ่ม icon Remote control (มีขีดทับ = ปิด, ส้ม = กำลังเปิด, เขียว = เปิด) ซ่อนหรือแสดงได้จากหน้าตั้งค่า หรือ `/subagents band`
- **Remote control** รัน `claude remote-control` ในโฟลเดอร์ของ session ให้เริ่มงานบนเครื่องนี้จากมือถือหรือ claude.ai/code ได้ หยุดเมื่อกดปิด ปิด session หรือ mod โหลดใหม่

## ติดตั้ง

ที่ prompt ของ Claude Code ใน terminal:

```
/plugin install subagent-control --marketplace thirddeity/subagent-control
```

ตอบ `y` เพื่อเพิ่ม marketplace แล้วกด Enter เพื่อเลือก scope (user)

จาก shell:

```bash
claude plugin install subagent-control --marketplace thirddeity/subagent-control
```

ใน desktop app (ที่ใช้ `/plugin` ไม่ได้): กด + ข้างช่องพิมพ์ → Plugins → Add marketplace ใส่ `thirddeity/subagent-control` แล้ว Add plugin

## หมายเหตุ

- **Effort:** มีผลเมื่อ Claude เรียกระดับของ mod นี้โดยตรง ส่วน agent ในตัวจะถูกเปลี่ยนแค่ model
- **Workflow:** agent ที่ workflow แตกออกมา และ agent ที่ resume ต่อจากเดิม ไม่ถูกกฎของ mod นี้ (agent ของ workflow เช่น Ultracode แสดงในแผงพร้อมชื่อ แต่ไม่นับในจำนวนที่ทำพร้อมกัน)

## ติดตั้ง + อัปเดตอัตโนมัติ (ทุกเครื่อง/ทุกบัญชี)

ครั้งเดียวต่อเครื่อง (ต่อบัญชี):

```bash
claude plugin marketplace add thirddeity/subagent-control
claude plugin install subagent-control@subagent-control
```

แล้วเปิด auto-update: ใน session พิมพ์ `/plugin` → แท็บ Marketplaces → `subagent-control` → Enable auto-update
(หรือใส่ `"autoUpdate": true` ใน `extraKnownMarketplaces.subagent-control` ของ `settings.json`)

auto-update เคยไม่ดึงเวอร์ชันใหม่ให้จริง ถ้าเลขเวอร์ชันที่หัวหน้าตั้งค่ายังเก่า ให้อัปเดตเอง:

```bash
claude plugin marketplace update subagent-control
claude plugin update subagent-control@subagent-control
```

> **อัปเดตจาก 0.x เป็น 1.0.0:**
> - 5 ระดับเหลือ 3: `:hardest` และ `:complex` รวมเข้ากับ `:careful` (ยาก) คำสั่งที่อ้างสองชื่อนั้นต้องเปลี่ยน effort ที่ตั้งไว้ของ careful, standard, light คงเดิม
> - Opus 5.5 และ Sonnet 5.5 ไม่มีให้เลือกแล้ว (ตั้งแต่ 1.0.1) ระดับที่เคยตั้งไว้เป็นสองรุ่นนี้ใช้ Opus 5.6 และ Sonnet 5.6 แทน โมเดลอื่นที่ตั้งไว้คงเดิม
> - เอาออก: การปิดรายระดับ (ระดับที่เคยปิดไว้กลับมาใช้ได้), การสลับเป็น Haiku อัตโนมัติ, การใช้ตามระดับและล้างประวัติ, ช่วงเวลาอื่นนอกจากวันนี้, วงแหวน usage และสีที่เคยเลือกให้วงแหวน

> **อัปเดตจาก 0.1.19 หรือเก่ากว่า:** model, effort และการเปิด/ปิดที่เคยตั้งต่อ role (ที่ปรึกษา, เขียนโค้ด ฯลฯ) ไม่ถูกย้ายมา ทุกระดับเริ่มที่ค่าเริ่มต้นในตารางด้านบน ให้ตั้งใหม่ในหน้าตั้งค่า และคำสั่งที่อ้าง agent type เดิม (`:advisor`, `:coder` ฯลฯ) ต้องเปลี่ยนเป็นชื่อระดับ

> ถ้าเคยอัปโหลด mod นี้ขึ้น claude.ai (Plugins → Created by you) ให้ลบออก ไม่งั้น Desktop จะใช้ตัวที่อัปโหลดแทนตัวนี้

## ปล่อยเวอร์ชันใหม่

```bash
./release.sh "อธิบายสิ่งที่แก้"
```

เพิ่มเลข version ให้เอง → validate + test → ถามยืนยัน → commit + push · ทุกเครื่องที่เปิด auto-update ควรดึงเวอร์ชันใหม่เองหลังข้อความแรกของ session (≤ 10 นาที) แล้วมีผลใน session ถัดไป ถ้าไม่ดึงให้ใช้คำสั่งอัปเดตเองด้านบน

## เครื่องที่พัฒนา: ติดตั้งจากโฟลเดอร์ (ไม่ต้องใช้ git)

```bash
claude plugin marketplace remove subagent-control   # ถ้าเคยเพิ่มจาก GitHub
claude plugin marketplace add ~/projects/subagent-control
claude plugin install subagent-control@subagent-control
```

`claude plugin list` จะขึ้น `Read from: ~/projects/subagent-control` = อ่านไฟล์จากโฟลเดอร์ตรงๆ แก้แล้ว**เปิด session ใหม่**ก็มีผล ไม่ต้อง bump version หรือ push · ใช้ `./release.sh` เฉพาะตอนอยากให้เครื่องอื่นได้ด้วย
