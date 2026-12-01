// Local-first simulator; protect editor and API behind an auth proxy before remote access.
// The source flow ships inside the image. Persist editor changes in /data/state.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const savedFlowPath = '/data/state/flows.json';
fs.mkdirSync('/data/state', { recursive: true });
if (!fs.existsSync(savedFlowPath)) {
    fs.copyFileSync('/data/flows.json', savedFlowPath);
} else {
    // Replace only unmodified widgets from earlier releases in a saved editor project.
    const saved = JSON.parse(fs.readFileSync(savedFlowPath, 'utf8'));
    const isSimulatorWidget = node => node.id === 'socno_ui_widget' && node.type === 'ui-template';
    const widget = saved.find(isSimulatorWidget);
    const previousWidgetHashes = [
        'b345fd5be8658a51beee3716cb88a61e734d67156fda013c013405a75bae538a',
        'cdf7b1e427705448f259208393fc62e564eb8ecae5ba268ba86e8c22316bbcef',
        '21ec2b1a8e9f4274777b0514f85fb2a29112cac5e73f3564b990570b158e8939',
        '10bc153c4e7704b4d9b6ddb1078c6c5a48b6366aae42d8a663f29451ed3bc66f',
        '404dcf065618b8a31d52be912bf8d931e06745f0c71e41645ad99565b25eac40',
        'ce0c19557a6dcba47e3d2f9188819e458ecf5a5b7a2ae8ff0e945c2acd9f2622',
        'cb217c8ebc0bb0704550cc9d5e90d0e239d2589aa91c51aa28cf927d59e24e5a',
        '45dbdbbc4a1e9ac16b5a9808d743d77da55dd14f14c8c13e1fb5f03d91bb71c6',
        '3f448cded0d8f070799fb5c25c3cd054d6c21cd3aa8469cd892443615a693098',
        'ef7a9a89bcbee967899c7ad53c55b495411d2dd3ec7051e15daf50acbde59827',
        'fb94afb36984fefccbf3717caf3ebcefcdba79fd61f96825fe6d06aa85d89f80',
        '6f1b7cb063dca6be481c9deb42f13c8af36ee37e670f88935bb30b7b75c1cfa5',
        '06499389b16ce5f4af3826a300b49c6a61d97d8dd1ca49cd4937844b8b22c327',
        'b37d6afbf581778db69b4a336677b52e83761f37192b58afaa5c3621b28fa27c',
        '5d84319334fac9c40b6bc183460dcb61cd403ae9c2f22923ccfbcabd422b7a20',
        '1eab1442a383e49d34c977c257279257602446cc8892b82db507e929425c426c',
        '3bcadc1c3b5e44aa0ce5e921d409a0e3b712dce55a8b0fda4465fe5f6b82b890'
    ];
    if (typeof widget?.format === 'string' && previousWidgetHashes.includes(createHash('sha256').update(widget.format.replaceAll('\r\n', '\n')).digest('hex'))) {
        const bundled = JSON.parse(fs.readFileSync('/data/flows.json', 'utf8'));
        const newWidget=bundled.find(isSimulatorWidget);
        widget.format=newWidget.format;
        if (widget.x===380 && widget.y===120) widget.x=newWidget.x;
        const theme=saved.find(n=>n.id==='socno_ui_theme');
        const oldAtlantic=theme?.name==='SOCNO Deep Atlantic' && theme.colors?.bgPage==='#e8f2f4' && theme.colors?.surface==='#e8f2f4' && theme.colors?.primary==='#1f6f8b' && theme.colors?.groupBg==='#ffffff' && theme.colors?.groupOutline==='#a7d7e0';
        if (oldAtlantic || theme?.name==='SOCNO Bright' && theme.colors?.primary==='#176d97' && theme.colors?.bgPage==='#f5f8fb' && theme.colors?.groupOutline==='#e1e8ee' && theme.colors?.surface==='#f2f6fa' && theme.colors?.groupBg==='#ffffff') {
            const updated=bundled.find(n=>n.id===theme.id);
            theme.name=updated.name;
            theme.colors=updated.colors;
        }
        const ids = new Set(saved.map(n => n.id));
        for (const node of bundled.filter(n => /^socno_dashboard_(reload|source)$|^socno_(http|fn|response)_(catalog_|events_delete$|restore-example$)/.test(n.id))) {
            if (!ids.has(node.id)) saved.push({...node, z:widget.z});
        }
        const tempPath = `${savedFlowPath}.${process.pid}.tmp`;
        fs.writeFileSync(tempPath, JSON.stringify(saved, null, 2) + '\n');
        fs.renameSync(tempPath, savedFlowPath);
    }
}
// Add the scenario endpoints to existing editor projects without replacing user flows.
{
    const saved = JSON.parse(fs.readFileSync(savedFlowPath, 'utf8'));
    const widget = saved.find(n => n.id === 'socno_ui_widget');
    const bundled = JSON.parse(fs.readFileSync('/data/flows.json', 'utf8'));
    const missing = bundled.filter(n => /^socno_(http|fn|response)_scenario_(import|export)$/.test(n.id) && !saved.some(s => s.id === n.id));
    if (widget && missing.length) {
        const temp = savedFlowPath + '.' + process.pid + '.tmp';
        fs.writeFileSync(temp, JSON.stringify([...saved, ...missing.map(n => ({...n, z:widget.z}))], null, 2));
        fs.renameSync(temp, savedFlowPath);
    }
}
const simulator = require('/data/lib/simulator.js').createSimulator({
    fusekiUrl: process.env.FUSEKI_URL || 'http://fuseki:3030/socno'
});
module.exports = {
    uiPort: process.env.PORT || 1880,
    httpAdminRoot: '/red',
    httpNodeRoot: '/',
    httpStatic: [
        { path: '/data/public', root: '/assets' },
        {
            path: '/data/landing',
            root: '/',
            middleware(req, res, next) {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    return next();
                }
                if (req.path === '/') {
                    return res.redirect('/dashboard/simulator');
                }
                if (req.path === '/favicon.ico') {
                    return res.redirect('/dashboard/favicon.ico');
                }
                return next();
            }
        }
    ],
    functionGlobalContext: {
        socnoSimulator: simulator,
        loadSocnoDashboard() {
            const read = ext => fs.readFileSync('/data/dashboard/simulator.' + ext, 'utf8');
            return [
                '<template>', read('html'), '</template>',
                '<script src="/assets/vendor/cytoscape.min.js"></script>',
                '<script>', read('js'), '</script>',
                '<style>', read('css'), '</style>'
            ].join('\n');
        }
    },
    credentialSecret: process.env.NODE_RED_CREDENTIAL_SECRET || 'local-demo',
    flowFile: 'state/flows.json',
    flowFilePretty: true,
    diagnostics: { enabled: false },
    editorTheme: { projects: { enabled: false } }
};
