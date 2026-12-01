async function openRecord(page,row=page.locator('.record-row').first()){
 await row.locator('.log-edit').click();
 return page.locator('#record-editor');
}
async function writeResult(page,values){
 for(const [key,value] of Object.entries(values)){
  await page.locator('#compact-fields [data-field='+key+']').fill(String(value));
 }
 await page.locator('#compact-save').click();
}
module.exports={openRecord,writeResult};
