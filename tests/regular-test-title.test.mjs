import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { regularTestTitle, importedTestTitle } from '../lib/tests/regular-test-title.mjs'
import { examDate, filterOfficial, filterCustom } from '../lib/dashboard/presentation.mjs'
const catalogue = JSON.parse(readFileSync(new URL('./fixtures/regular-test-title-catalogue.json', import.meta.url)))
test('all 38 real catalogue metadata rows produce the approved unique titles', () => {
  assert.equal(catalogue.length, 38)
  const renamed = catalogue.map(row => ({ ...row, title: importedTestTitle({ ...row, test_type:'previous_year' }) }))
  assert.equal(new Set(renamed.map(r => r.title)).size, 38)
  for (let i=0; i<catalogue.length; i++) {
    assert.equal(renamed[i].title, catalogue[i].expected)
    assert.deepEqual(examDate(renamed[i]), examDate(catalogue[i]))
  }
  assert.deepEqual(filterOfficial(renamed).map(t=>t.test_id), filterOfficial(catalogue).map(t=>t.test_id))
  assert.deepEqual(filterOfficial(renamed,{sort:'oldest'}).map(t=>t.test_id), filterOfficial(catalogue,{sort:'oldest'}).map(t=>t.test_id))
  for (const year of new Set(catalogue.map(t=>String(t.year)))) {
    assert.deepEqual(filterOfficial(renamed,{year}).map(t=>t.test_id),filterOfficial(catalogue,{year}).map(t=>t.test_id))
  }
  for(let month=1;month<=12;month++) {
    assert.deepEqual(filterOfficial(renamed,{month:String(month)}).map(t=>t.test_id),filterOfficial(catalogue,{month:String(month)}).map(t=>t.test_id))
  }
})
test('single, combined, abbreviations and explicitly labelled shifts are canonical',()=>{
  assert.equal(regularTestTitle({session:'Dec',year:2015,paper:'Paper II & Paper III'}),'December 2015 — Papers II & III')
  assert.equal(regularTestTitle({session:'July',year:'2016',paper:'Paper-II & Paper-III Combined'}),'July 2016 — Papers II & III')
  assert.equal(regularTestTitle({session:'Sep.',year:'2026',paper:'Paper-2',shift:1}),'September 2026 — Paper II (Shift 1)')
  assert.equal(regularTestTitle({test_id:'UGC_NET_FS_2026_JUN',paper:'Paper II (Shift 2)'}),'June 2026 — Paper II (Shift 2)')
  assert.equal(regularTestTitle({test_id:'UGC_NET_FS_2011_DEC_02',session:'December',year:2011,paper:'Paper-II'}),'December 2011 — Paper II')
  assert.equal(regularTestTitle({session:'September',year:2026,paper:'Papers II & III',shift:'Shift 1'}),'September 2026 — Papers II & III (Shift 1)')
  assert.equal(regularTestTitle({session:'06',year:2026}),'June 2026 — Paper II')
})
test('invalid or ambiguous metadata fails before import; other test types retain legacy behavior',()=>{
  for (const payload of [
    {session:'Season',year:2026}, {session:'June',year:26}, {session:'June',year:2026,paper:'Paper I'},
    {session:'June',year:2026,paper:'Paper II (Shift 1)',shift:2}, {session:'June',year:2026,shift:'morning'}
  ]) assert.throws(()=>regularTestTitle(payload))
  assert.equal(importedTestTitle({test_type:'mock',exam_name:'Mock test',paper:'Paper-I'}),'Mock test — Paper-I')
})
test('new titles remain searchable with old prefix, paper spelling, session, access, ID and shift',()=>{
  const t = [{title:'June 2025 — Paper II',test_id:'UGC_NET_FS_2025_06',is_premium:false,test_type:'previous_year'},
    {title:'December 2015 — Papers II & III',test_id:'UGC_NET_FS_2015_DEC',is_premium:true,test_type:'previous_year'}]
  for(const search of ['UGC NET June 2025','June 2025 — Paper-II','UGC_NET_FS_2025_06','Forensic Science June 2025']) assert.deepEqual(filterOfficial(t,{search}),[t[0]])
  assert.deepEqual(filterOfficial(t,{search:'Paper-II & Paper-III',access:'premium'}),[t[1]])
  assert.deepEqual(filterOfficial(t,{search:'UGC NET'}),t)
  assert.deepEqual(examDate({title:'June 2026 — Paper II (Shift 1)',test_id:'UGC_NET_FS_2026_09'}),{year:2026,month:6})
  const custom=[{id:'a',title:'Dec practice',test_id:'custom_a'}]
  assert.deepEqual(filterCustom(custom,{search:'UGC NET'}),[])
})
