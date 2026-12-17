#!/bin/bash
# ปล่อยเวอร์ชันใหม่ของ subagent-control ให้ทุกเครื่อง/ทุกบัญชีอัปเดตเอง
#   ./release.sh "อธิบายสิ่งที่แก้"
# ทำ: เพิ่มเลข version (ถ้ายังไม่ได้เพิ่ม) → validate + test → commit → push
# เครื่องที่ติดตั้งจาก marketplace นี้และเปิด autoUpdate จะดึงเวอร์ชันใหม่เองหลังข้อความแรกของ session (≤ 10 นาที)
set -euo pipefail
cd "$(dirname "$0")"
MANIFEST=.claude-plugin/plugin.json

msg="${1:-}"
[ -n "$msg" ] || { echo 'ใส่ข้อความด้วย เช่น: ./release.sh "แก้ให้ใช้ sub-agent จริง"' >&2; exit 1; }
[ "$(git branch --show-current)" = main ] || { echo "ต้องอยู่ branch main" >&2; exit 1; }

git fetch -q origin main
if [ -n "$(git rev-list HEAD..origin/main)" ]; then
  echo "GitHub มี commit ใหม่กว่าเครื่องนี้ — รัน git pull ก่อน" >&2; exit 1
fi
if [ -z "$(git status --porcelain)" ] && [ -z "$(git rev-list origin/main..HEAD)" ]; then
  echo "ไม่มีอะไรเปลี่ยน"; exit 0
fi

ver() { sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$1" | head -1; }
cur=$(ver "$MANIFEST")
pub=$(git show "origin/main:$MANIFEST" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
# version ต้องเปลี่ยน ไม่งั้นเครื่องอื่นไม่ดึงของใหม่ (cache ตาม version)
if [ "$cur" = "$pub" ]; then
  IFS=. read -r a b c <<<"$cur"
  cur="$a.$b.$((c + 1))"
  perl -pi -e "s/(\"version\"\\s*:\\s*\")[^\"]*/\${1}$cur/" "$MANIFEST"
fi
echo "เวอร์ชัน: $pub → $cur"
# เลขที่แสดงในหัวแผง
perl -pi -e "s/^const VERSION = '[^']*'/const VERSION = '$cur'/" hooks/register.tsx
grep -q "^const VERSION = '$cur'" hooks/register.tsx || { echo "เขียนเลขเวอร์ชันลง hooks/register.tsx ไม่ได้" >&2; exit 1; }

claude plugin validate . >/dev/null
claude plugin test .

echo
git status --short
printf 'commit + push ไฟล์ข้างบนเป็น %s ? [y/N] ' "$cur"
read -r yn
case "$yn" in y|Y) ;; *) echo "ยกเลิก (ไฟล์ยังอยู่เหมือนเดิม)"; exit 1 ;; esac

git add -A
# push รอบก่อนล้มเหลว = commit ไว้แล้ว เหลือแค่ push
git diff --cached --quiet || git commit -q -m "$msg, bump to $cur"
git push -q origin main
echo "ปล่อย $cur แล้ว"

# เครื่องนี้: อัปเดตทุกบัญชีทันที (auto-update ของ Claude ไม่ได้ดึงให้จริง — 0.1.6 ค้างอยู่ทั้งที่ออก 0.1.8 แล้ว)
for d in "$HOME"/.claude "$HOME"/.claude-*; do
  [ -f "$d/plugins/installed_plugins.json" ] || continue
  grep -q '"subagent-control@subagent-control"' "$d/plugins/installed_plugins.json" || continue
  CLAUDE_CONFIG_DIR="$d" claude plugin marketplace update subagent-control >/dev/null 2>&1 || true
  if CLAUDE_CONFIG_DIR="$d" claude plugin update subagent-control@subagent-control -s user >/dev/null 2>&1; then
    echo "✓ $(basename "$d") → $cur"
  else
    echo "✗ $(basename "$d") อัปเดตไม่สำเร็จ — รัน: CLAUDE_CONFIG_DIR=$d claude plugin update subagent-control@subagent-control" >&2
  fi
done
echo "เปิด session ใหม่ (หรือ /reload-plugins) เพื่อใช้เวอร์ชันใหม่ · เครื่องอื่นรัน: claude plugin update subagent-control@subagent-control"

# แอป Claude desktop: ถ้ามี subagent-control จาก claude.ai (Organization library / My Uploads) แอปจะใช้ตัวนั้นก่อนตัวในเครื่องเสมอ
# ("exists in both remote and local. Using remote.") — release นี้กับ /reload-plugins จึงไม่มีผลจนกว่าตัวบน claude.ai จะเป็นเวอร์ชันใหม่
"$(dirname "$0")/check-remote.sh" "$cur" || true

