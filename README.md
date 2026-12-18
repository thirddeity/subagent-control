# subagent-control

Mod สำหรับ Claude Code ที่เพิ่มแผง **sub-agents** ไว้ข้างแชท และแถบสถานะไว้เหนือช่องพิมพ์ ใช้ควบคุมว่า Claude จะแตกงานให้ sub-agent ไหม และงานแต่ละแบบใช้ model ไหน

A Claude Code mod that adds a sub-agents pane: turn sub-agents on or off, pick a model and effort per difficulty tier, see usage rings and per-agent token history, and start Remote Control.

## ทำอะไรได้บ้าง

- **เปิด/ปิด sub-agents** ด้วยสวิตช์ที่หัวแผง หรือใช้ `/subagents on` / `/subagents off` ถ้าปิดไว้ Claude จะทำทุกอย่างเองใน thread หลัก
- **ตั้งค่าตามระดับงาน** แบ่งตามความยาก ไม่ใช่ประเภทงาน จึงใช้กับโค้ด เอกสาร งานออกแบบ หรือค้นคว้าได้ทุกระดับ แต่ละระดับเลือก model และความลึกในการคิด (effort) ได้จากปุ่ม icon และเลิกใช้ระดับไหนก็เอาติ๊กหน้าชื่อออก (terminal เป็นตัวเลือกแบบข้อความ)

  | ระดับ | ใช้เมื่อ | Agent type | ค่าเริ่มต้น |
  |---|---|---|---|
  | ยากที่สุด | ระดับอื่นแก้ไม่ได้ | `subagent-control:hardest` | Opus 5.5 · max |
  | ซับซ้อน | ยังไม่รู้คำตอบ ต้องสืบหรือคิดเอง | `subagent-control:complex` | Opus 5.5 · xhigh |
  | ละเอียด | รู้วิธีแล้ว แต่พลาดไม่ได้ | `subagent-control:careful` | Opus 5.5 · high |
  | ทั่วไป | งานปกติที่โจทย์ชัด | `subagent-control:standard` | Sonnet 5.5 · medium |
  | เบา | งานซ้ำ ค้นหา รันคำสั่ง | `subagent-control:light` | Haiku 5.5 · low |

  Agent ในตัวถูกจับคู่ให้อัตโนมัติ: Plan → ละเอียด, general-purpose → ทั่วไป, Explore → เบา ทุกระดับแก้ไฟล์ได้ งานที่ห้ามแก้ (รีวิว ค้นหา วางแผน) Claude เป็นคนสั่งไว้ใน brief
- **เริ่มเองโดยไม่ต้องสั่ง** เมื่อเปิดสวิตช์ Claude จะเลือก skill ที่ตรงกับงานและแตก sub-agent เองเมื่องานคุ้มที่จะแยก และบอกชื่อ skill ให้ sub-agent ใช้ต่อ คำถามสั้น ๆ ยังตอบเอง ส่วนงานที่ย้อนกลับยาก เช่น push ส่งข้อความ หรือลบ ยังต้องถามก่อน
- **โหมดแบ่งงาน** เลือกในหน้าตั้งค่า หรือ `/subagents mode economy|normal|max` เปลี่ยนแค่วิธีที่ Claude แบ่งงาน ไม่เปลี่ยน model/effort
  - **ประหยัด:** แบ่งเฉพาะงานใหญ่ ไม่แน่ใจใช้ระดับต่ำกว่า ไม่ใช้ยากที่สุดถ้าไม่สั่ง รีวิวเบา ส่งกลับแก้ได้ 1 รอบ
  - **ปกติ** (ค่าเริ่มต้น): วางแผน แบ่งงานพร้อม brief ครบ รันงานอิสระพร้อมกัน รีวิวทุกชิ้นแบบจับผิด ส่งกลับแก้ได้ 2 รอบ
  - **เค้นสมอง:** แบ่งละเอียด ไม่แน่ใจใช้ระดับสูงกว่า งานไม่เล็กมีรีวิวอิสระระดับละเอียดเพิ่ม รันตรวจซ้ำเองเสมอ
- **ทำงานร่วมกัน** sub-agent คุยกันเองไม่ได้ Claude ใน thread หลักเป็นตัวส่งต่อผลและแหล่งอ้างอิงจากตัวหนึ่งไปอีกตัว
- **ควบคุม usage** สลับเป็น Haiku ได้ (เมื่อ usage 5 ชั่วโมงถึงระดับที่ตั้ง ทุกระดับจะเปลี่ยนไปใช้ Haiku) และจำกัดจำนวน sub-agent ที่ทำงานพร้อมกันได้
- **วงแหวน usage** ซ้อน 3 วง: นอก 7 วัน (แดง), กลาง 5 ชั่วโมง (ฟ้า), ใน context (เขียว) พร้อมเวลารีเซ็ต เปลี่ยนสีแต่ละวงได้ 8 สีในหน้าตั้งค่า (ตัวเลขบนวงเปลี่ยนเป็นขาว/เข้มให้อ่านออกเอง)
- **แถบเหนือช่องพิมพ์** เส้นเดียวแบ่งสีตามโมเดล พร้อมจำนวน tokens ที่แต่ละโมเดลใช้ใน session นี้ (thread หลัก + sub-agents) ซ่อนหรือแสดงได้จากหน้าตั้งค่า หรือ `/subagents band`
- **Tasks** งานของ sub-agent ใน session นี้ พร้อม model · effort เวลา และ tokens ที่เดินสดระหว่างทำ (effort จากที่ engine ส่งจริง ไม่งั้นใช้ค่าที่ตั้งของระดับ ไม่รู้ก็ไม่แสดง)
  - Claude ตัวเล็กโตตามระดับ: เบา = เด็กเล็ก, ทั่วไป = นักเรียน, ละเอียด = วัยรุ่นใส่แว่น, ซับซ้อน = ผู้ใหญ่ถือหนังสือ, ยากที่สุด = ศาสตราจารย์ (agent ในตัว เช่น Explore เป็นนักเรียน)
  - Claude ตัวเล็กเต้นเมื่อกำลังทำ ยกแขนยิ้มเมื่อเสร็จ เป็นสีเทามีกากบาทเมื่อไม่สำเร็จ และเทานิ่งเมื่อไม่ทราบผล (terminal ใช้ ● ✓ ✗ ○)
- **หน้าตั้งค่า** (ปุ่มเฟือง) รวมการใช้ตามโมเดล, Remote control, ระดับงาน, โหมดแบ่งงาน, ขีดจำกัด, การใช้ตามระดับ และสีวงแหวน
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
- **Workflow:** agent ที่ workflow แตกออกมา และ agent ที่ resume ต่อจากเดิม ไม่ถูกกฎของ mod นี้

## ติดตั้ง + อัปเดตอัตโนมัติ (ทุกเครื่อง/ทุกบัญชี)

ครั้งเดียวต่อเครื่อง (ต่อบัญชี):

```bash
claude plugin marketplace add thirddeity/subagent-control
claude plugin install subagent-control@subagent-control
```

แล้วเปิด auto-update: ใน session พิมพ์ `/plugin` → แท็บ Marketplaces → `subagent-control` → Enable auto-update
(หรือใส่ `"autoUpdate": true` ใน `extraKnownMarketplaces.subagent-control` ของ `settings.json`)

auto-update เคยไม่ดึงเวอร์ชันใหม่ให้จริง ถ้าเลขเวอร์ชันที่หัวแผงยังเก่า ให้อัปเดตเอง:

```bash
claude plugin marketplace update subagent-control
claude plugin update subagent-control@subagent-control
```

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
