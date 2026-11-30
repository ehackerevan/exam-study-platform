"""Recheck the source-backed 2026-11-30 import. Optional local PDF + baseline checks."""
import json,re,hashlib,argparse,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];D=ROOT/'02_考古題與題庫/官方來源_20261130'
load=lambda p:json.loads(Path(p).read_text(encoding='utf-8'))
norm=lambda s:re.sub(r'\s+','',re.sub(r'^【[^】]*】\s*','',s))
def main():
 a=argparse.ArgumentParser();a.add_argument('--pdf',action='store_true');a.add_argument('--baseline',action='store_true');args=a.parse_args()
 manifest=load(D/'manifest.json');review=load(D/'逐題覆核.json');pending=load(D/'待核對.json')
 paths={'cf':'01_教材來源/消費金融內部控制與稽核重點教材/questions.json','der':'02_考古題與題庫/新增題庫/衍生性金融商品/study-pack.json','inv':'02_考古題與題庫/新增題庫/投資型保險/study-pack.json','sfi':'01_教材來源/金融市場常識與職業道德題庫_116年版/questions.json','esg':'01_教材來源/永續發展基礎能力重點教材/questions.json','trust':'01_教材來源/信託業務人員重點教材/full_exam_bank.json'}
 packs={k:load(ROOT/p) for k,p in paths.items()};questions={k:({q['id']:q for qs in d.values() for q in qs} if k=='trust' else {q['id']:q for q in d['questions']}) for k,d in packs.items()};new={}
 for k in ['cf','der','inv']:
  ids=[q['id'] for q in packs[k]['questions']];assert len(ids)==len(set(ids)),k
 for row in review:
  k='cf' if row['id'].startswith('cf-') else 'der' if row['id'].startswith('derivatives-') else 'esg' if row['id'].startswith('esg-') else 'inv';q=questions[k][row['id']];new.setdefault(k,set()).add(q['id']);assert norm(q['question'])==norm(row['question']),q['id'];assert q['options']==row['options'];assert q['answer']==int(row['officialAnswer'])-1==row['answer'];assert q['chapterId']==row['chapterId'];assert q.get('sourceExam',{}).get('number',row['number'])==row['number'];assert row['status']=='verified'
 assert {k:len(v) for k,v in new.items()}=={'cf':130,'der':60,'inv':149,'esg':9}
 assert len(pending)==1 and pending[0]['id']=='investment-1150823-2-100'
 assert all(pending[0]['id'] not in values for values in questions.values())
 for correction in manifest['corrections']:
  id=correction['id'];k='sfi' if id.startswith('financial-') else 'trust' if id.startswith('past-') else 'esg';q=questions[k][id];assert q['answer']==correction['after_answer'];assert q.get('acceptedAnswers')==correction.get('acceptedAnswers')
 assert questions['sfi']['financial-market-522']['answer']==1
 assert questions['sfi']['financial-market-543']['answer']==0
 assert questions['esg']['esg-115-5-40']['acceptedAnswers']==[0,2]
 raw=load_raw();assert len(raw)>=manifest['archive_total_after'];assert len([q for q in raw if q['category']=='消費金融' and q['period']=='50'])==130
 q=next(q for q in raw if q['category']=='永續發展' and q['period']=='115-5' and q['number']==40);assert q['acceptedAnswers']==[0,2]
 pdf_checks=0
 if args.pdf:
  import pymupdf
  files={f['file']:f for f in manifest['files']}
  for f in files.values():p=D/f['file'];assert hashlib.sha256(p.read_bytes()).hexdigest()==f['sha256'],p
  for row in review+pending:
   p=D/row['file'];doc=pymupdf.open(p);page=doc[row['page']-1];blocks=page.get_text('blocks');blocks.sort(key=lambda b:(b[0]>=page.rect.width/2,b[1],b[0]));text=norm(''.join(b[4] for b in blocks))
   for field in [row['question'],*row['options']]:assert norm(field) in text,(row['id'],field)
   ans=pymupdf.open(D/row['answerFile']);tables=[t.extract() for page in ans for t in page.find_tables().tables]
   if row['file'].startswith('sfi-esg'):
    found={int(n):str(ord(v)-64) for n,v in re.findall(r'\b(\d{1,2})\s+([A-D])\b',' '.join(p.get_text() for p in ans))}
   elif row['file'].startswith('investment'):
    found={int(n):v for rows in tables for ns,vs in zip(rows[::2],rows[1::2]) if ns[0]=='題號' and vs[0]=='標準答案' for n,v in zip(ns[1:],vs[1:]) if n and n.isdigit()}
   else:
    col=2 if row['subject']=='實務' else 1;found={int(r[0]):r[col] for rows in tables for r in rows if r[0] and r[0].isdigit()}
   assert str(found[row['number']]).strip()==row['officialAnswer'];pdf_checks+=1
 baseline_checks=0
 if args.baseline:
  allowed={c['id'] for c in manifest['corrections']}
  for k,p in paths.items():
   old=json.loads(subprocess.check_output(['git','show',manifest['baseline_commit']+':'+p],cwd=ROOT));oldqs=({q['id']:q for qs in old.values() for q in qs} if k=='trust' else {q['id']:q for q in old['questions']})
   for id,q in oldqs.items():
    assert id in questions[k],('removed ID',id)
    if id not in allowed:assert q==questions[k][id],('unrelated mutation',id)
    else:
     assert all(q.get(field)==questions[k][id].get(field) for field in q if field!='answer'),id
    baseline_checks+=1
 report={'new_verified':len(review),'new_periods':3,'quarantined':len(pending),'official_answer_corrections':len(manifest['corrections']),'pdf_questions_rechecked':pdf_checks,'baseline_records_preserved':baseline_checks,'status':'PASS'}
 print(json.dumps(report,ensure_ascii=False));return report

def load_raw():
 s=(ROOT/'02_考古題與題庫/歷屆考古題_完整題庫大全.html').read_text();return json.loads(re.search(r'const RAW_QUESTIONS = (\[.*\]);',s)[1])
if __name__=='__main__':main()
