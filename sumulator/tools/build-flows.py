#!/usr/bin/env python3
"""Generate the Node-RED dashboard file loader, widget and simulator API flows."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# The running widget receives its template through msg.ui_update.format.
source = '<template><p role="status">Loading simulator dashboard…</p></template>'
config = [
    {
        'id': 'socno_ui_base', 'type': 'ui-base', 'name': 'SOCNO Simulator',
        'path': '/dashboard', 'includeClientData': True,
        'acceptsClientConfig': ['ui-template'], 'showPathInSidebar': True,
        'navigationStyle': 'temporary', 'titleBarStyle': 'fixed'
    },
    {
        'id': 'socno_ui_theme', 'type': 'ui-theme', 'name': 'SOCNO Deep Atlantic',
        'colors': {'surface': '#0f2f4a', 'primary': '#1f6f8b', 'bgPage': '#041426',
                   'groupBg': '#0f2f4a', 'groupOutline': '#a7d7e0'},
        'sizes': {'density': 'comfortable', 'pagePadding': '12px',
                  'groupGap': '12px', 'groupBorderRadius': '10px', 'widgetGap': '12px'}
    },
    {
        'id': 'socno_ui_page', 'type': 'ui-page', 'name': 'Simulator',
        'ui': 'socno_ui_base', 'path': '/simulator', 'icon': 'lan', 'layout': 'grid',
        'theme': 'socno_ui_theme', 'order': 1, 'className': '', 'visible': 'true', 'disabled': 'false',
        'breakpoints': [{'name': 'Default', 'px': 0, 'cols': 3},
                        {'name': 'Tablet', 'px': 576, 'cols': 6},
                        {'name': 'Small Desktop', 'px': 768, 'cols': 9},
                        {'name': 'Desktop', 'px': 1024, 'cols': 12}]
    },
    {
        'id': 'socno_ui_group', 'type': 'ui-group', 'name': 'SOCNO',
        'page': 'socno_ui_page', 'width': '12', 'height': '1', 'order': 1,
        'showTitle': False, 'className': '', 'visible': 'true', 'disabled': 'false'
    }
]
flows = [
    {'id': 'socno_tab', 'type': 'tab', 'label': 'SOCNO – REST & Dashboard', 'disabled': False,
     'info': 'Backend: Node-RED Function Nodes call a simulator module in /data/lib/simulator.js. Fuseki stores the SOCNO ontology and scenario data in separate named graphs.'},
    *config,
    {
        'id':'socno_dashboard_reload', 'type':'inject', 'z':'socno_tab', 'name':'Reload dashboard files',
        'props':[], 'repeat':'', 'crontab':'', 'once':True, 'onceDelay':0.4,
        'x':140, 'y':120, 'wires':[['socno_dashboard_source']]
    },
    {
        'id':'socno_dashboard_source', 'type':'function', 'z':'socno_tab', 'name':'Load template, script and style',
        'func':"msg.ui_update = { format: global.get('loadSocnoDashboard')() };\nreturn msg;",
        'info':'Reads dashboard/simulator.html, simulator.js and simulator.css from the project mount.',
        'outputs':1, 'x':410, 'y':120, 'wires':[['socno_ui_widget']]
    },
    {
        'id': 'socno_ui_widget', 'type': 'ui-template', 'z': 'socno_tab',
        'group': 'socno_ui_group', 'page': '', 'ui': '', 'name': 'SOCNO Simulator UI',
        'order': 1, 'width': '12', 'height': '0', 'head': '', 'format': source,
        'storeOutMessages': False, 'passthru': False, 'resendOnRefresh': False,
        'templateScope': 'local', 'className': '', 'x': 690, 'y': 120, 'wires': [[]]
    }
]

endpoints = [
    ('health', 'get', 'health', 220),
    ('state', 'get', 'getState', 280),
    ('entities', 'post', 'addEntity', 340),
    ('routes', 'post', 'addRoute', 400),
    ('dependencies', 'post', 'addDependency', 460),
    ('relations', 'post', 'addRelation', 490),
    ('events', 'post', 'addEvent', 520),
    ('events/delete', 'post', 'deleteEvent', 550),
    ('reset', 'post', 'reset', 580),
    ('restore-example', 'post', 'restoreExample', 620),
    ('scenario/export', 'get', 'exportScenario', 900),
    ('scenario/import', 'post', 'importScenario', 960),
    ('catalog/preview', 'post', 'previewEntity', 660),
    ('catalog/update', 'post', 'editEntity', 720),
    ('catalog/delete', 'post', 'deleteEntity', 780),
    ('catalog/unlink', 'post', 'removeReference', 840)
]
for name, method, action, y in endpoints:
    key = name.replace('/', '_')
    in_id, fn_id, resp_id = f'socno_http_{key}', f'socno_fn_{key}', f'socno_response_{key}'
    flows.append({
        'id': in_id, 'type': 'http in', 'z': 'socno_tab', 'name': f'{method.upper()} {name}',
        'url': '/api/socno/' + name, 'method': method, 'upload': False,
        'swaggerDoc': '', 'x': 130, 'y': y, 'wires': [[fn_id]]
    })
    body_expr = 'msg.payload || {}' if method == 'post' else ''
    function_code = f'''const svc = global.get('socnoSimulator');
Promise.resolve().then(() => svc.{action}({body_expr})).then(result => {{
    msg.payload = result;
    msg.statusCode = 200;
    msg.headers = {{ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }};
    node.send(msg);
    node.done();
}}).catch(error => {{
    msg.statusCode = error.status || 500;
    msg.payload = {{ error: error.message || 'Unknown simulator error' }};
    msg.headers = {{ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }};
    node.warn(error.message);
    node.send(msg);
    node.done();
}});
return null;'''
    flows.append({
        'id': fn_id, 'type': 'function', 'z': 'socno_tab',
        'name': 'SOCNO: ' + action, 'func': function_code,
        'outputs': 1, 'timeout': 30, 'noerr': 0, 'initialize': '', 'finalize': '',
        'libs': [], 'x': 365, 'y': y, 'wires': [[resp_id]]
    })
    flows.append({
        'id': resp_id, 'type': 'http response', 'z': 'socno_tab', 'name': 'JSON',
        'statusCode': '', 'headers': {}, 'x': 585, 'y': y, 'wires': []
    })

(root := ROOT / 'node-red/flows.json').write_text(json.dumps(flows, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(f'Wrote {root}: {len(flows)} Node-RED nodes.')
