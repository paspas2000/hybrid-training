async function openRecord(page,row=page.locator('.record-row').first()){
 await row.locator('.log-edit').click();
 return page.locator('#record-editor');
}
async function writeResult(page,values){
 await beginEntry(page);
 // Let the previous write finish rebuilding the fields before entering another result.
 await page.waitForFunction(()=>!document.querySelector('#compact-entry').hasAttribute('data-saving'));
 const grouped=Number(values.sets)>1&&await page.locator('#compact-group').isVisible();
 const failed=String(values.reps)==='0'&&await page.locator('#compact-fail').isVisible();
 if(grouped&&!await page.locator('#compact-group').evaluate(details=>details.open)){
  await page.locator('#compact-group summary').click();
 }
 for(const [key,value] of Object.entries(values)){
  if(key==='reps'&&failed)continue;
  await page.locator('#compact-entry [data-field='+key+']').fill(String(value));
 }
 await page.locator(grouped?'#compact-save-group':failed?'#compact-fail':'#compact-save').click();
}
async function beginEntry(page){
 if(await page.locator('#block-workspace[data-preparing]').isVisible()){
  await page.locator('#timer-toggle').click();
  await page.locator('#block-workspace[data-preparing]').waitFor({state:'hidden'});
 }
}
async function openDetails(page,selector){
 const details=page.locator(selector);
 if(await details.getAttribute('open')===null)await details.locator(':scope > summary').click();
}
module.exports={openRecord,writeResult,beginEntry,openDetails};
