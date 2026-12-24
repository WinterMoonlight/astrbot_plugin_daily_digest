import {initHelp} from './ui.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const help = initHelp();
const defaults = {output_mode:'text',template_id:'shorekeeper',name:'',groups:[],recipient:'',provider_id:'',persona_id:'',personal_background:'',frequency:'daily',weekdays:[0],time:'08:00',timezone:'Asia/Shanghai',lookback_hours:24,lead_minutes:30,candidate_days:7,selection_hours:24,prompt:'提取重要通知、待办与截止时间、变更与取消，分类展示，空分类省略。合并重复事项，保留来源与日期；不明确的信息标为待确认，忽略闲聊。'};
let selected = null, selectedRun = null, tasks = [], metadata = {models:[],personas:[],groups:[]}, page = 1, pollToken = 0;
let bridge, initialized = false, deletionPreview = null, deleting = false;
let savedSettings = {};
let imageToken = 0, writing = false;
const runLabels={queued:'排队中',generating:'生成中',ready:'预览完成',prepared:'正文已准备',sent:'简报已发送',partial:'部分投递失败',unknown:'投递结果未知',missed:'遗漏计划，需手动补发',empty:'无重要内容',failed:'生成失败',cancelled:'已取消'};
const stateNames={awaiting_native_choice:'等待重复任务确认',native_reused_changed:'复用任务已变化',native_paused:'原生任务已停用',native_absent:'原生任务已结束或删除（送达未确认）',pending:'待处理',scheduled:'等待提醒',retry_wait:'等待重试',sending:'发送中',acknowledged:'已确认发送',failed:'失败',unknown:'结果未知',held:'已停止',active:'可选择',awaiting_delivery:'等待询问成功',awaiting_choice:'等待指定时间',expired:'已过期',superseded:'已被新清单替换',cancelled:'已取消',missed:'已错过',confirmed:'已确认',rejected:'已拒绝'};
const stateName=state=>stateNames[state]||state;
function message(text, error=false){$('message').textContent=text;$('message').className=error?'error':'';}
async function api(action, values={}){
  // AstrBot's host unwraps response.data and rejects failed HTTP requests.
  return await bridge.apiPost('rpc', {action,...values});
}
async function guard(fn, button){
  if(button){button.disabled=true;button.setAttribute('aria-busy','true');}
  try{await fn();}catch(e){message(e.message || String(e),true);}
  finally{if(button){button.removeAttribute('aria-busy');button.disabled=false;if(['archive','toggle'].includes(button.id))button.disabled=!selected||!!selected.archived;if(['save','generate'].includes(button.id))button.disabled=!!selected?.archived;if(button.id==='delete-task')button.disabled=!selected?.archived;}}
}
function option(select,value,label){const node=document.createElement('option');node.value=value;node.textContent=label;select.append(node);}
function options(select,values,current,emptyLabel='请选择'){select.replaceChildren();option(select,'',emptyLabel);for(const v of values)option(select,v.id,v.label||v.id);if(current&&!values.some(v=>v.id===current))option(select,current,`${current}（当前不可用）`);select.value=current||'';}
function ask(title,description,action){
  const dialog=$('decision');
  $('decision-title').textContent=title;
  $('decision-description').textContent=description;
  $('decision-confirm').textContent=action;
  dialog.returnValue='cancel';
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});
    dialog.showModal();
  });
}

function changed(config=readConfig()){
  const saved={...defaults,...selected?.config};
  return Object.keys(defaults).some(key=>JSON.stringify(config[key])!==JSON.stringify(saved[key]))
    || [...form.querySelectorAll('input[type=number]')].some(input=>!input.value);
}

async function switchTask(task){
  if(writing)return;
  if(task && task.id===selected?.id && task.version===selected.version){
    tab('config');
    return;
  }
  if(changed() && !await ask('放弃未保存的修改？','切换后，当前表单的修改会丢失。可以先返回保存配置。','放弃并切换'))return;
  message('');
  fill(task);
}

async function writeTask(fn){
  if(writing)return;
  const layout=document.querySelector('.layout');
  writing=true;
  layout.inert=true;
  try{return await fn();}
  finally{writing=false;layout.inert=false;}
}

function validateTask(complete){
  const data=readConfig();
  const fail=(input,text)=>{
    tab('config');
    if(input===$('source-groups'))input.closest('details').open=true;
    message(text,true);
    input.focus();
    input.scrollIntoView({block:'center'});
    return false;
  };
  if(complete&&!data.name.trim())return fail($('task-name'),'请填写任务名称。');
  if((complete||data.recipient)&&!/^[^:]+:FriendMessage:[0-9]+$/.test(data.recipient))
    return fail($('recipient'),'请填写完整的私聊会话标识。私聊机器人发送 /sid 可获取。');
  if(complete&&!data.groups.length)return fail($('group-picker'),'请至少添加一个消息来源群。');
  if(data.groups.some(group=>!/^[^:]+:GroupMessage:[0-9]+$/.test(group)))
    return fail($('source-groups'),'请检查源群标识，每行填写一个「平台实例:GroupMessage:群号」。');
  if(complete&&!metadata.models.some(model=>model.id===data.provider_id))
    return fail($('provider'),'请选择可用的总结模型。');
  if(data.output_mode==='image'&&!(metadata.templates||[]).some(t=>t.id===data.template_id))
    return fail($('template-id'),'请选择可用图片模板，或改用文字输出。');
  if(complete&&!data.prompt.trim())return fail($('summary-prompt'),'请填写总结提示词。');
  if(!data.time)return fail($('schedule-time'),'请设置执行时间。');
  if(!data.timezone.trim())return fail($('timezone'),'请填写时区，例如 Asia/Shanghai。');
  if(data.frequency==='weekly'&&!data.weekdays.length)
    return fail(form.querySelector('[name=weekday]'),'每周执行至少需要选择一天。');
  for(const field of form.querySelectorAll('input[type=number]')){
    if(!field.value||!field.validity.valid)
      return fail(field,form.querySelector('label[for="'+field.id+'"]').textContent+'需为不小于 '+field.min+' 的整数。');
  }
  return true;
}

function readConfig(){
  const data={};
  for(const key of Object.keys(defaults)){
    if(key==='weekdays')data[key]=[...document.querySelectorAll('[name=weekday]:checked')].map(x=>Number(x.value));
    else if(key==='groups')data[key]=form.elements.groups.value.split('\n').map(x=>x.trim()).filter(Boolean);
    else data[key]=typeof defaults[key]==='number'?Number(form.elements[key].value):form.elements[key].value;
  }
  data.groups=[...new Set(data.groups)];
  if(data.frequency==='daily'&&!data.weekdays.length)data.weekdays=[0];
  return data;
}
function fill(task){
  selected=task;selectedRun=null;page=1;pollToken++;
  const data={...structuredClone(defaults),...task?.config};
  $('task-title').textContent=task?.config.name||'新建任务';
  for(const key of Object.keys(defaults)){
    if(key==='weekdays')document.querySelectorAll('[name=weekday]').forEach(x=>x.checked=data.weekdays.includes(Number(x.value)));
    else if(key==='groups')form.elements.groups.value=data.groups.join('\n');
    else form.elements[key].value=data[key];
  }
  options(form.elements.provider_id,metadata.models.map(m=>({id:m.id,label:`${m.id} · ${m.model}`})),data.provider_id);
  options(form.elements.persona_id,metadata.personas,data.persona_id,'沿用 AstrBot 会话人格');
  options(form.elements.template_id,(metadata.templates||[]).map(t=>({id:t.id,label:t.name})),data.template_id,'请选择模板');
  $('group-search').value='';
  form.customLookback=false;
  outputFields(); resetImage();
  taskState();$('delivery-panel').hidden=true;
  $('weekdays').hidden=data.frequency!=='weekly';
  $('coverage-panel').hidden=true;
  $('preview-state').textContent='';$('preview-text').textContent='尚无预览。';$('preview-meta').textContent='';
  $('run-list').textContent='切换到执行记录查看。';
  renderGroups();renderTasks();
  tab('config');
}
function renderTasks(){
  $('tasks').replaceChildren();
  const visible=tasks.filter(t=>!t.archived||$('show-archived').checked);
  $('task-count').textContent=visible.length;
  if(!visible.length){const p=document.createElement('div');p.className='empty-tasks';const title=document.createElement('strong');title.textContent='暂无简报任务';p.append(title,document.createTextNode('保存后即可在这里查看。'));$('tasks').append(p);}
  for(const task of visible){const b=document.createElement('button');b.className='task'+(task.id===selected?.id?' is-selected':'');if(task.id===selected?.id)b.setAttribute('aria-current','true');const title=document.createElement('strong');title.textContent=task.config.name||'未命名任务';const status=document.createElement('small');const dot=document.createElement('span');dot.className='status-dot'+(task.enabled?' enabled':'');dot.setAttribute('aria-hidden','true');status.append(dot,document.createTextNode(`${task.archived?'已归档':task.enabled?'已启用':'停用'} · ${task.config.frequency==='weekly'?'每周':'每日'} ${task.config.time}`));b.append(title,status);b.onclick=()=>switchTask(task);$('tasks').append(b);}
}
function scheduleText(config){
  if(config.frequency==='daily')return '每日';
  if(!config.weekdays.length)return '未选择执行日';
  return '每周'+config.weekdays.map(day=>'一二三四五六日'[day]).join('、');
}

function updatePlan(){
  const fields=form.elements;
  const config=readConfig();
  const dirty=changed(config);
  const state=!selected?'未保存':selected.archived?'已归档':selected.enabled?'已启用':'停用';
  $('task-status').textContent=selected&&dirty?state+' · 有修改':state;
  $('task-status').dataset.dirty=String(dirty);
  $('generate').textContent=selected&&!dirty?'生成预览':'保存并生成预览';
  $('preview-hint').textContent=dirty&&selected?.enabled
    ?'生成前会保存修改，后续正式投递也将使用新配置。'
    :'预览使用当前配置，已有结果不会随编辑自动更新。';
  $('toggle').textContent=selected?.enabled?'停用任务':selected&&dirty?'保存并启用':'启用任务';
  $('save-hint').textContent=selected?.archived?'归档任务仅供查看。':selected?.enabled
    ?'保存会更新后续投递，停用不会保存修改。'
    :'可以先保存不完整的配置，启用前需补齐。';
  for(const button of form.querySelectorAll('[data-field] button')){
    button.setAttribute('aria-pressed',String($(button.parentElement.dataset.field).value===button.value));
  }
  for(const button of form.querySelectorAll('[data-days]')){
    button.setAttribute('aria-pressed',String(config.weekdays.join('')===button.dataset.days));
  }
  const days=config.frequency==='daily'?[0,1,2,3,4,5,6]:config.weekdays;
  const gaps=days.map((day,index)=>24*((days[index+1]??days[0]+7)-day));
  const overlap=gaps.some(hours=>config.lookback_hours>hours);
  const gap=gaps.some(hours=>config.lookback_hours<hours);
  $('window-hint').textContent=!days.length?'请先选择每周执行日。':
    [overlap?'相邻简报可能重复读取消息。':'',gap?'部分时段的消息可能漏读。':''].join('')||'回看时长与计划间隔一致。';
  $('plan-frequency').title=scheduleText(config);
  $('plan-time').textContent=fields.time.value||'--:--';
  $('plan-frequency').textContent=fields.frequency.value==='weekly'?'每周':'每日';
  $('plan-zone').textContent=fields.timezone.value||'未设置时区';
  const format=fields.output_mode.value==='image'?'图片':'文字';
  $('plan-detail').textContent=config.groups.length+' 个群  ·  回看 '+(fields.lookback_hours.value||'—')+' 小时  ·  '+format;
}
form.addEventListener('input',updatePlan);
form.addEventListener('change',updatePlan);
function filterGroups(){
  const query=$('group-search').value.trim().toLowerCase();
  const selectedGroups=new Set(readConfig().groups);
  const picker=$('group-picker');
  picker.replaceChildren();
  const matches=metadata.groups.filter(g=>!selectedGroups.has(g.umo)&&
    [g.name,g.umo,g.id].some(value=>String(value).toLowerCase().includes(query)));
  option(picker,'',matches.length?'选择一个群，添加到简报':query?'没有匹配的未选群':'暂无可添加的群，可手动填写');
  for(const group of matches)option(picker,group.umo,(group.name||'未命名群')+' · '+group.id+' · '+group.umo.split(':')[0]);
}
$('group-search').oninput=filterGroups;
$('group-search').onkeydown=event=>{
  if(event.key!=='Enter')return;
  event.preventDefault();
  const picker=$('group-picker');
  if(picker.options.length===2){picker.selectedIndex=1;picker.dispatchEvent(new Event('change',{bubbles:true}));}
  else picker.focus();
};
function renderGroups(){
  filterGroups();
  updatePlan();
  const groups=[...new Set(form.elements.groups.value.split('\n').map(x=>x.trim()).filter(Boolean))];
  $('selected-groups').replaceChildren();$('group-count').textContent=groups.length?`${groups.length} 个群`:'未选择';

  for(const umo of groups){const group=metadata.groups.find(item=>item.umo===umo);const chip=document.createElement('span');chip.className='group-chip';const label=document.createElement('span');label.textContent=group?`${group.name||'未命名群'} · ${group.id}`:umo;const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','移除源群 '+label.textContent);remove.disabled=!!selected?.archived;remove.onclick=()=>{form.elements.groups.value=groups.filter(value=>value!==umo).join('\n');renderGroups();};chip.append(label,remove);$('selected-groups').append(chip);}
}
function taskState(){
  $('delete-task').disabled=!selected?.archived;
  $('archive').disabled=!selected||selected.archived;$('save').disabled=!!selected?.archived;
  $('toggle').disabled=!selected||selected.archived;$('generate').disabled=!!selected?.archived||$('generate').hasAttribute('aria-busy');
  $('task-status').dataset.state=!selected?'draft':selected.archived?'archived':selected.enabled?'enabled':'disabled';
  form.querySelectorAll('input,select,textarea,.preset-row button').forEach(node=>node.disabled=!!selected?.archived);
  updatePlan();
}
async function reload(){const data=await api('list');tasks=data.tasks;savedSettings={...data.settings};renderTasks();for(const [id,key] of Object.entries(settingFields))$(id).value=data.settings[key];if(data.runtime_error)message('投递执行器异常：'+data.runtime_error,true);return data;}
async function save(){
  if(selected&&!changed()){message('配置没有变化。');return selected;}
  const saved=await api('save',{id:selected?.id,version:selected?.version,config:readConfig()});
  selected=saved;$('task-title').textContent=saved.config.name||'未命名任务';$('archive').disabled=false;
  taskState();await reload();message(saved.enabled?'已保存，新配置用于后续计划。':'已保存，任务保持停用。');return saved;
}
function outputFields(){
  $('template-field').hidden=form.elements.output_mode.value!=='image';
  const template=(metadata.templates||[]).find(t=>t.id===form.elements.template_id.value);
  $('template-note').textContent=(template?.warnings||[]).join('；');
}
function resetImage(){
  imageToken++;$('image-preview').hidden=true;$('preview-image').removeAttribute('src');$('image-download').removeAttribute('href');$('image-status').textContent='';
}
async function loadImage(run){
  resetImage();const token=imageToken;
  const delivery=run.result?.delivery;
  if(delivery?.format!=='image'){
    if(delivery?.requested==='image')$('image-status').textContent=delivery.reason||'本次使用文字输出。';
    return;
  }
  $('image-status').textContent='正在读取图片…';
  try{
    const data=await api('image',{id:run.id});
    if(token!==imageToken)return;
    if(typeof data.src!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(data.src))throw new Error('无效的图片数据');
    $('preview-image').src=data.src;$('image-download').href=data.src;$('image-preview').hidden=false;
    $('image-status').textContent=`图片 ${delivery.width} × ${delivery.height} · 日程清单仍以文字发送`;
  }catch(e){if(token===imageToken)$('image-status').textContent='图片预览不可用：'+e.message;}
}
form.elements.output_mode.onchange=outputFields;
form.elements.template_id.onchange=outputFields;
function showCoverage(coverage){
  const list=$('coverage-list');
  list.replaceChildren();
  $('coverage-panel').hidden=!Array.isArray(coverage)||!coverage.length;
  if($('coverage-panel').hidden)return;
  for(const item of coverage){
    const row=document.createElement('div');
    const name=document.createElement('span');
    const status=document.createElement('span');
    name.textContent=item.group_name||item.group_id||item.group;
    if(item.read==='failed'){
      status.textContent='读取失败';
      status.className='danger-text';
    }else{
      status.textContent='读取 '+item.count+' 条'+(item.skipped?' · 跳过 '+item.skipped+' 条':'');
    }
    row.append(name,status);
    list.append(row);
  }
}
function showRun(run){
  showCoverage(run.result?.coverage);
  loadImage(run);
  selectedRun=run;$('delivery-panel').hidden=run.kind!=='scheduled';
  $('preview-state').textContent=`${runLabels[run.status]||run.status}${run.error?'：'+run.error:''}`;
  $('preview-text').textContent=run.result?.summary||'暂无简报正文。';
  $('preview-meta').textContent=run.result?JSON.stringify({...run.result,summary:undefined},null,2):'';
}
async function records(){
  if(!selected){$('run-list').textContent='请先保存任务。';return;}
  const task=selected, requestedPage=page;
  const runs=await api('runs',{id:task.id,page});
  if(task!==selected||requestedPage!==page)return;
  $('run-list').replaceChildren();
  if(!runs.length)$('run-list').textContent='当前页没有执行记录。';
  for(const run of runs){const row=document.createElement('div');row.className='run';const button=document.createElement('button');const title=document.createElement('span');title.textContent=new Date(run.snapshot?.planned_at||run.created_at).toLocaleString();const status=document.createElement('small');status.textContent=`${run.kind==='scheduled'?'正式计划':'预览'} · ${runLabels[run.status]||run.status}`;button.append(title,status);button.onclick=()=>guard(async()=>{pollToken++;tab('preview');showRun(run);if(run.kind==='scheduled')await delivery();});row.append(button);$('run-list').append(row);}
  $('more').disabled=runs.length<30;
  $('previous-page').disabled=page<=1;$('record-page').textContent=`第 ${page} 页`;
}
function tab(name){help.hide();document.querySelectorAll('.tab').forEach(x=>x.hidden=x.id!==name);document.querySelectorAll('[data-tab]').forEach(x=>{const active=x.dataset.tab===name;x.setAttribute('aria-selected',String(active));x.tabIndex=active?0:-1;if(active)x.setAttribute('aria-current','page');else x.removeAttribute('aria-current');});if(name==='records')guard(records);if(name==='reminders')guard(related);}
const tabButtons=[...document.querySelectorAll('[data-tab]')];
tabButtons.forEach((x,index)=>{x.onclick=()=>tab(x.dataset.tab);x.onkeydown=event=>{let next;if(event.key==='ArrowRight')next=(index+1)%tabButtons.length;else if(event.key==='ArrowLeft')next=(index+tabButtons.length-1)%tabButtons.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabButtons.length-1;else return;event.preventDefault();tabButtons[next].focus();tab(tabButtons[next].dataset.tab);};});
for(const [i,name] of ['一','二','三','四','五','六','日'].entries()){const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.name='weekday';input.value=i;label.append(input,document.createTextNode('周'+name));document.querySelector('.day-options').append(label);}
for(const zone of Intl.supportedValuesOf?.('timeZone')||['Asia/Shanghai','Asia/Tokyo','Europe/London','America/New_York'])option($('zones'),zone,zone);
$('lookback').addEventListener('input',()=>{form.customLookback=true;});
form.elements.frequency.onchange=()=>{
  const weekly=form.elements.frequency.value==='weekly';
  $('weekdays').hidden=!weekly;
  if(!selected&&!form.customLookback)$('lookback').value=weekly?168:24;
};
for(const button of form.querySelectorAll('[data-field] button')){
  button.onclick=()=>{
    const input=$(button.parentElement.dataset.field);
    input.value=button.value;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  };
}
for(const button of form.querySelectorAll('[data-days]')){
  button.onclick=()=>{
    for(const day of form.querySelectorAll('[name=weekday]'))day.checked=button.dataset.days.includes(day.value);
    updatePlan();
  };
}
$('group-picker').onchange=()=>{
  const value=$('group-picker').value;
  if(!value)return;
  form.elements.groups.value=[...readConfig().groups,value].join('\n');
  $('group-search').value='';
  renderGroups();
};
form.elements.groups.oninput=renderGroups;
form.onsubmit=e=>{
  e.preventDefault();
  if(validateTask(!!selected?.enabled))guard(()=>writeTask(save),$('save'));
};
$('new').onclick=()=>switchTask(null);
$('refresh').onclick=()=>initialized?guard(async()=>{
  await reload();
  const latest=tasks.find(task=>task.id===selected?.id);
  if(selected&&latest?.version!==selected.version)await switchTask(latest||null);
},$('refresh')):initializeView();
const settingFields={concurrency:'concurrency',retention:'retention_days','text-limit':'text_limit','send-interval':'send_interval','generation-timeout':'generation_timeout','call-budget':'call_budget','reply-limit':'reply_message_limit'};
$('settings-open').onclick=()=>{if(!initialized){message('请等待页面加载完成后再打开全局设置。',true);return;}for(const [id,key] of Object.entries(settingFields))$(id).value=savedSettings[key];$('settings-dialog').showModal();};
for(const id of ['settings-close','settings-dismiss'])$(id).onclick=()=>$('settings-dialog').close();
$('settings-form').onsubmit=event=>{event.preventDefault();return guard(async()=>{const values={};for(const [id,key] of Object.entries(settingFields))values[key]=Number($(id).value);await api('settings',{values});savedSettings={...savedSettings,...values};$('settings-dialog').close();message('全局设置已保存。');},$('settings-save'));};
$('archive').onclick=()=>guard(async()=>{
  if(!selected||!await ask('归档任务？','归档后停止后续投递，保留记录与已有提醒。'+(changed()?'未保存的修改会丢失。':''),'确认归档'))return;
  await writeTask(async()=>{
    await api('archive',{id:selected.id,version:selected.version});
    fill(null);await reload();message('任务已归档，执行记录保留。');
  });
},$('archive'));
function deleteReady(){ $('delete-confirm').disabled=deleting||!deletionPreview||deletionPreview.busy||!deletionPreview.archived||$('delete-confirmation').value!=='彻底删除'; }
$('delete-task').onclick=()=>guard(async()=>{
  if(!selected)return;
  deletionPreview=await api('delete_preview',{id:selected.id});
  const p=deletionPreview;
  $('delete-name').textContent=`任务：${p.name||'未命名任务'}`;
  $('delete-counts').textContent=`将清除 ${p.runs} 条执行记录、${p.lists} 份候选清单；关联 ${p.unique_reminders} 条独有提醒、${p.shared_reminders} 条共享提醒。`;
  $('delete-legacy').textContent=p.legacy_reply_texts?`同时清空该收件人 ${p.legacy_reply_texts} 条无法归属任务的旧操作反馈文本，保留防重 ID。其他任务的配置、简报和提醒不受影响。`:'';
  $('delete-reminders').checked=p.cancel_unique;
  $('delete-reminders').disabled=p.resuming||!(p.cancellable_unique_reminders??p.unique_reminders);
  $('delete-shared').textContent=p.resuming?'此前删除尚未完成，将沿用原提醒处理方式继续；已取消的提醒不会重建。':`共享提醒始终保留，仅解除与本任务的关联。保留的独有提醒也会解除关联，继续独立存在。`;
  if(p.reused_reminders)$('delete-shared').textContent+=` 其中 ${p.reused_reminders} 条复用的原生任务始终保留，不会被插件取消。`;
  $('delete-confirmation').value='';
  $('delete-error').textContent=p.busy?'仍有生成、发送或私聊操作正在进行，请稍后重新打开确认页。':'';
  deleteReady();$('delete-dialog').showModal();
},$('delete-task'));
$('delete-confirmation').oninput=deleteReady;
$('delete-cancel').onclick=()=>{if(!deleting)$('delete-dialog').close();};
$('delete-dialog').oncancel=e=>{if(deleting)e.preventDefault();};
$('delete-confirm').onclick=async()=>{
  if($('delete-confirm').disabled)return;
  deleting=true;deleteReady();$('delete-cancel').disabled=true;$('delete-reminders').disabled=true;
  try{
    await api('delete',{id:deletionPreview.id,version:deletionPreview.version,token:deletionPreview.token,
      cancel_unique:$('delete-reminders').checked,confirmation:$('delete-confirmation').value});
    $('delete-dialog').close();deletionPreview=null;fill(null);await reload();
    message('任务及其内容已彻底删除。已保留最小防重凭据；提醒按确认的方式处理。');
  }catch(e){$('delete-error').textContent=(e.message||String(e))+' 请关闭并重新打开确认页后重试。';deletionPreview=null;}
  finally{deleting=false;$('delete-cancel').disabled=false;deleteReady();}
};
$('more').onclick=()=>{page++;guard(records);};
$('previous-page').onclick=()=>{if(page>1){page--;guard(records);}};
$('show-archived').onchange=renderTasks;
$('toggle').onclick=()=>guard(async()=>{
  if(!selected)return;
  const enable=!selected.enabled;
  if(enable){
    if(!validateTask(true))return;
    const config=readConfig();
    const summary=[config.name,config.recipient,scheduleText(config)+' '+config.time+' · '+config.timezone,
      config.groups.length+' 个群 · '+(config.output_mode==='image'?'图片':'文字')+' · '+config.provider_id,
      '从下一个计划时点开始，自动生成并私聊发送。'].join('\n');
    if(!await ask('确认自动投递',summary,changed()?'保存并启用':'确认启用'))return;
  }
  await writeTask(async()=>{
    if(enable&&changed())await save();
    selected=await api('enable',{id:selected.id,version:selected.version,enabled:enable});
    taskState();await reload();
    message(enable?'已启用，从下一计划时点开始执行。':'已停用，既有提醒保持不变。');
  });
},$('toggle'));
function textNode(tag,text){const node=document.createElement(tag);node.textContent=text;return node;}
function actionButton(label,fn){const button=textNode('button',label);button.onclick=()=>guard(fn,button);return button;}
function receiptCard(part,refresh){
  const card=document.createElement('div');card.className='card';card.append(textNode('strong',`${({digest:'简报',inquiry:'日程询问',no_schedule:'无可添加日程说明',reminder:'提醒',change:'变更询问',reply:'回复'})[part.channel]||part.channel} #${part.ordinal+1} · ${stateName(part.state)}`));
  if(part.body)card.append(textNode('pre',part.kind==='image'?'[简报图片]':part.body));
  if(part.receipt)card.append(textNode('p','回执：'+part.receipt));
  if(part.error)card.append(textNode('p',part.error));
  if(part.state==='unknown')for(const [outcome,label] of [['acknowledged','已在 QQ 核实发送成功'],['failed','已在 QQ 核实未发送']])card.append(actionButton(label,async()=>{await api('resolve',{id:part.id,outcome});await refresh();message('已记录核对结果；未发送部分仍需明确补发。');}));
  return card;
}
async function delivery(){if(!selectedRun)return;const run=selectedRun;const data=await api('delivery',{id:run.id});if(run!==selectedRun)return;showRun(data.run);$('delivery-parts').replaceChildren();for(const part of data.parts)$('delivery-parts').append(receiptCard(part,delivery));}
$('delivery-refresh').onclick=()=>guard(delivery,$('delivery-refresh'));
$('catchup-preview').onclick=()=>guard(async()=>{if(!selectedRun)return;const id=selectedRun.id;const token=++pollToken;await api('catchup_preview',{id});if(token!==pollToken)return;message('正在准备补发预览，尚未提交发送。');while(token===pollToken){const run=await api('run',{id});if(token!==pollToken)return;showRun(run);if(!['queued','generating','ready'].includes(run.status)){await delivery();break;}await new Promise(r=>setTimeout(r,1000));}},$('catchup-preview'));
for(const [id,channel] of [['resend-digest','digest'],['resend-inquiry','inquiry'],['resend-no-schedule','no_schedule']])$(id).onclick=()=>guard(async()=>{if(!selectedRun)return;await api('resend',{id:selectedRun.id,channel});message('已提交未成功部分，请刷新查看回执。');await delivery();},$(id));
let dynamicFieldId=0;
function field(card,label,value=''){
  const node=document.createElement('div'),heading=document.createElement('div'),labelNode=document.createElement('label'),input=document.createElement('input'),tip=document.createElement('button');
  node.className='field';heading.className='field-label';input.id=`reminder-field-${++dynamicFieldId}`;input.value=value;labelNode.htmlFor=input.id;labelNode.textContent=label;
  tip.type='button';tip.className='help';tip.textContent='?';tip.setAttribute('aria-label',label+'说明');
  tip.dataset.help=label.startsWith('事项')?'活动实际开始的时间。请填写带时区的 ISO 时间，例如 2026-12-01T15:00:00+08:00；调整事项时间时会按原提前量计算提醒，除非同时指定提醒时间。':label.includes('可选')?'留空沿用这次确认原有的时间安排，填写则使用本次指定的提醒时间。格式为带时区的 ISO 时间，例如 2026-12-01T14:30:00+08:00。':'机器人触发提醒的时间，不能晚于事项开始时间。请填写带时区的 ISO 时间，例如 2026-12-01T14:30:00+08:00。';
  heading.append(labelNode,tip);node.append(heading,input);card.append(node);return input;
}
function nativeConflictCard(card,change){
  const resolve=async(accept,values={})=>{const result=await api('change',{id:change.id,accept,values});message(result.message);await related();};
  for(const [index,item] of change.proposal.candidates.entries()){
    card.append(textNode('p',`${index+1}. ${item.name} · ${item.at} · ${item.enabled?'启用':'停用'} · ${item.run_once?'一次性':'周期任务'}`));
    if(change.state==='pending')card.append(actionButton(`复用第 ${index+1} 个任务`,()=>resolve(true,{native_choice:'reuse',native_job_id:item.id})));
  }
  card.append(textNode('p','复用会保留原任务的时间、内容和启停状态，后续请在 AstrBot「未来任务」管理。'));
  if(change.state==='pending')card.append(actionButton('仍然新建',()=>resolve(true,{native_choice:'create'})),actionButton('放弃本次新增',()=>resolve(false)));
}
async function related(){
  const container=$('related-list');container.replaceChildren();if(!selected){container.textContent='请先选择任务。';return;}
  const task=selected;
  const data=await api('related',{id:task.id});
  if(task!==selected)return;
  for(const list of data.list){const card=document.createElement('div');card.className='card';card.append(textNode('h3',`候选清单 ${list.id.slice(0,8)} · ${stateName(list.state)}`),textNode('p',`有效至：${list.expires_at||'尚未成功询问'}`));for(const [i,item] of list.items.entries()){card.append(textNode('p',`${i+1}. ${item.title} · ${item.event_at}`));if(item.condition)card.append(textNode('p',item.condition));}container.append(card);}
  for(const reminder of data.reminder){
    const card=document.createElement('div');card.className='card';
    card.append(textNode('h3',`${reminder.title} · ${stateName(reminder.state)}`),textNode('p',`提醒 ${reminder.id.slice(0,8)} · ${reminder.recipient} · 关联 ${reminder.task_ids.length} 个任务`));
    if(reminder.native_owned){
      card.append(textNode('p',`原生未来任务：${reminder.native_name||reminder.title} · ID ${reminder.native_job_id||'尚未确认创建'}`),textNode('p',`原生计划：${reminder.native_schedule||reminder.remind_at} · ${reminder.native_enabled===false?'停用':'由原生执行'}`));
      if(reminder.native_error)card.append(textNode('p',reminder.native_error));
    }
    const eventAt=field(card,'事项时间（带时区）',reminder.event_at),remindAt=field(card,'提醒时间（带时区）',reminder.remind_at);
    if(reminder.native_link_mode==='reused'){
      eventAt.disabled=true;remindAt.disabled=true;
      card.append(textNode('p','已复用原有原生任务。修改或取消请前往 AstrBot「未来任务」；删除本插件任务不会删除该原生任务。'));
    }else if(!['cancelled','native_absent'].includes(reminder.state)){
      card.append(actionButton('保存本次修改',async()=>{const values={};if(eventAt.value!==reminder.event_at)values.event_at=eventAt.value;if(remindAt.value!==reminder.remind_at)values.remind_at=remindAt.value;if(!Object.keys(values).length){message('时间未变化。');return;}const result=await api('reminder',{id:reminder.id,version:reminder.version,operation:'modify',values});message(result.message);await related();}),actionButton('取消该提醒',async()=>{const result=await api('reminder',{id:reminder.id,version:reminder.version,operation:'cancel'});message(result.message);await related();}));
    }
    container.append(card);
  }
  for(const change of data.change){
    const card=document.createElement('div');card.className='card';const proposal=change.proposal;
    const target=data.reminder.find(x=>x.id===proposal.reminder_id)?.title||data.list.find(x=>x.id===proposal.list_id)?.items[proposal.index-1]?.title||'关联事项';
    const operation={select:'添加所选日程',modify:'调整事项或提醒时间',cancel:'取消已有提醒',native_conflict:'核对已有原生任务'}[proposal.action]||'调整关联事项';
    card.append(textNode('h3',`确认 ${change.id.slice(0,8)} · ${stateName(change.state)}`),textNode('p',`${target}：${change.reason}`),textNode('p',operation+(proposal.event_at?'，事项时间 '+proposal.event_at:'')));
    if(proposal.action==='native_conflict')nativeConflictCard(card,change);
    else if(change.state==='pending'){const when=field(card,'本次指定提醒时间（可选，带时区）');for(const accept of [true,false])card.append(actionButton(accept?'确认此项操作':'拒绝并保留原提醒',async()=>{const result=await api('change',{id:change.id,accept,values:when.value?{remind_at:when.value}:{}});message(result.message);await related();}));}
    container.append(card);
  }
  for(const part of data.outbox.filter(x=>['failed','unknown'].includes(x.state)))container.append(receiptCard(part,related));
  if(!container.childNodes.length)container.textContent='暂无关联清单或提醒。';
}
$('related-refresh').onclick=()=>guard(related,$('related-refresh'));
$('generate').onclick=()=>guard(async()=>{
  if(!validateTask(true))return;
  const token=++pollToken;
  const run=await writeTask(async()=>{
    const task=await save();
    return api('preview',{id:task.id,version:task.version});
  });
  if(!run||token!==pollToken)return;
  message('预览已入队。');
  while(token===pollToken){const current=await api('run',{id:run.id});if(token!==pollToken)return;showRun(current);if(!['queued','generating'].includes(current.status)){message(current.status==='failed'?'预览失败，请查看执行详情。':'预览处理结束，请查看下方结果。');break;}await new Promise(resolve=>setTimeout(resolve,1000));}
},$('generate'));
async function initializeView(){await guard(async()=>{
  message('正在加载任务与可选配置…');
  bridge=window.AstrBotPluginView;if(!bridge)throw new Error('请从 AstrBot 插件详情打开此页面。');
  await bridge.ready();const initial=await reload();metadata=await api('metadata');
  fill(null);initialized=true;document.querySelector('.layout').inert=false;
  const warnings=[...metadata.warnings];if(initial.runtime_error)warnings.push('投递执行器异常：'+initial.runtime_error);
  message(warnings.join('；'),warnings.length>0);
},$('refresh'));}
await initializeView();
