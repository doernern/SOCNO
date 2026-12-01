export default {
  data () {
    const fixedGroups = [
      { name: 'Networks & flows', types: ['CommunicationNetwork', 'CommunicationLink', 'DataFlow'] },
      { name: 'Physical infrastructure', types: ['CableSegment', 'PhysicalTermination'] }
    ]

    return {
      confirmMessage:'', pairedDraft:null, tab: 'topology', state: null, loading: true, busy: false, error: '', notice: '', graphReady: false, polling: null,
      selectedId: '', selectedFlowId: '', domainFilter: '', showSupport: true,
      showCommunication:false, topologyNetwork:'',
      tabs: [{ key: 'topology', label: 'Topology' }, { key: 'entities', label: 'Instances' }, { key: 'simulation', label: 'Simulation' }, { key: 'impact', label: 'Impact' }],
      fixedGroups, collapsedGroups:{}, drafts: {}, editing: null, conceptFilter: '', previewText: '', concept: 'NetworkNode', inspectedInstance: '', workspace: 'Catalog',
      tools: ['Catalog', 'Network', 'Relationships', 'Dependencies'],
      fullscreenPanel: '', overlayCollapsed:false, networkInspection: '', modeDescriptions:{
        Relationship:'Which property connects these two instances?',
        Dependency:'Which instance relies on another to remain available?',
        Link:'Which two nodes does one directed communication step connect?',
        Flow:'Which node sends the data, and which node is its destination?',
        Route:'Which sequence of links carries this flow from source to destination?'
      }, networkMode:'Relationship', paletteFilter:'', positions:{}, camera:[0,0,920,460], boardInitialized:false, draggingGraph:null, graphTarget:'', dependencyEdit:null, networkDrafts:{Link:this.blankDraft('CommunicationLink'),Flow:this.blankDraft('DataFlow')}, simulationPositions:{}, networkCamera:null,
      relationLabels: {
        linkSourceNode: { label:'Communication link source node', left:'Communication link', right:'Source node', endpoint:'source' },
        linkTargetNode: { label:'Communication link target node', left:'Communication link', right:'Target node', endpoint:'target' },
        flowSourceNode: { label:'Data flow source node', left:'Data flow', right:'Source node', endpoint:'source' },
        flowTargetNode: { label:'Data flow target node', left:'Data flow', right:'Target node', endpoint:'target' },
        usesCommunicationTechnology: { label:'Link uses technology', left:'CommunicationLink', right:'CommunicationTechnology' },
        usesNetworkTechnology: { label:'Network uses technology', left:'CommunicationNetwork', right:'CommunicationTechnology' },
        usesCommunicationChannelType: { label:'Technology uses channel', left:'CommunicationTechnology', right:'CommunicationChannel' },
        usesCommunicationMedium: { label:'Channel uses medium', left:'CommunicationChannel', right:'CommunicationMedium' },

        hasNode: { label: 'Network membership of a node', left: 'Network', right: 'Member node' },
        hasLink: { label: 'Network membership of a link', left: 'Network', right: 'Member link' },
        hasNetworkNode: { label: 'Platform hosts a node', left: 'Host platform', right: 'Hosted node' },
        hasPhysicalTermination: { label: 'Cable has a termination', left: 'Cable segment', right: 'Physical termination' }
      },
      dependencyTypes: ['PhysicalAttachment', 'PowerSupply', 'ControlDependency', 'DataTransport'],
      route: { flow: '', id:'', label: '', priority: 2, links: [] },
      dependency: { label: '', dependent: '', required: '', type: 'PhysicalAttachment', mandatory: true },
      relation: { relation: 'hasNode', subject: '', object: '' },
      incident: { type: '', target: '', description: '', id:'', original:null }
    }
  },
  computed: {
    simulating () { return this.tab==='simulation' },
    connectionMode () { return ['Link','Flow'].includes(this.networkMode) },
    connectionDraft () { return this.networkDrafts[this.networkMode] },
    entities () { return this.state?.entities || [] },
    conceptGroups () {
      const groups = this.state?.catalog?.groups || {}
      return [{name:'Network nodes',types:groups.NetworkNode || []}, {name:'Platforms',types:groups.Platform || []}, ...this.fixedGroups, {name:'Communication media',types:groups.CommunicationMedium || []}, {name:'Communication channels',types:groups.CommunicationChannel || []}, {name:'Communication technologies',types:groups.CommunicationTechnology || []}]
    },
    filteredGroups () {
      const query = this.conceptFilter.toLowerCase().replace(/\s/g,'')
      return this.conceptGroups.map(g => ({ ...g, types:g.types.filter(t => t.toLowerCase().includes(query)) })).filter(g => g.types.length)
    },
    createTypes () { return this.conceptGroups.flatMap(g => g.types) },
    entity () { return this.editing || this.drafts[this.concept] || this.blankDraft(this.concept) },
    familyTypes () { return this.state?.catalog?.groups[this.familyFor(this.entity.type)] || [] },
    classificationFields () {
      if (this.isNodeType(this.entity.type)) return [{key:'hasNetworkRole',label:'Network roles'}]
      if (!this.isPlatformType(this.entity.type)) return []
      const fields = [{key:'supportsOperatingDomain',label:'Operating domains'}]
      if ([this.entity.type,...this.entity.extraTypes].some(t => this.state.catalog.vehicles.includes(t))) fields.push({key:'supportsControlMode',label:'Control modes'})
      return fields
    },
    mediaField () {
      const property=Object.keys(this.state?.catalog.mediaTargets[this.entity.type] || {})[0]
      if (property) return {property,label:this.words(this.state.catalog.propertyRanges[property].range)}
    },
    mediaCandidates () {
      if (!this.mediaField) return []
      return this.entities.filter(e=>this.matchesMedia([this.entity.type,...this.entity.extraTypes],this.mediaField.property,e)).sort(this.byLabel)
    },
    invalidMedia () {
      return this.mediaField ? this.entity.mediaRelations[this.mediaField.property].filter(id=>!this.mediaCandidates.some(e=>e.id===id)) : []
    },
    classDefinition () { return this.state?.catalog.classDefinitions[this.entity.type] || [] },
    previewKey () {
      if (this.tab !== 'entities' || this.workspace !== 'Catalog' || !this.familyTypes.length) return ''
      const {type, extraTypes, properties, witnesses} = this.entity
      const evidence={...witnesses}
      if (this.mediaField) {
        const p=this.mediaField.property
        evidence[p]=this.entities.filter(e=>this.entity.mediaRelations[p].includes(e.id)).flatMap(e=>e.types)
      }
      return JSON.stringify({type,extraTypes,properties,witnesses:evidence})
    },
    visibleEntities () { return this.instancesOf(this.concept) },
    neighbors () {
      const neighbors = new Map()
      const connect = (from, label, to, key = from + label + to) => {
        if (!from || !to) return
        for (const [id, other, direction] of [[from, to, '→'], [to, from, '←']]) {
          if (!neighbors.has(id)) neighbors.set(id, [])
          neighbors.get(id).push({ other, direction, label, key })
        }
      }
      for (const r of this.state?.relations || []) connect(r.subject, r.relation, r.object)
      for (const e of [...this.links, ...this.flows]) {
        connect(e.id, e.type==='DataFlow' ? 'flowSourceNode' : 'linkSourceNode', e.source)
        connect(e.id, e.type==='DataFlow' ? 'flowTargetNode' : 'linkTargetNode', e.target)
        connect(e.id, 'carriedByCableSegment', e.cable)
      }
      for (const d of this.state?.dependencies || []) connect(d.dependent, 'dependentEntity → requiredEntity · ' + d.label, d.required, d.id)
      return neighbors
    },
    linkById () { return new Map(this.links.map(link => [link.id, link])) },
    routeFlow () { return this.flows.find(f => f.id === this.route.flow) },
    routeSelection () {
      const ids=new Set()
      if (this.routeFlow) {
        ids.add(this.routeFlow.source); ids.add(this.routeFlow.target)
        for (const id of this.route.links) {
          const link=this.linkById.get(id)
          if (link) { ids.add(id); ids.add(link.source); ids.add(link.target) }
        }
      }
      return ids
    },
    routeEnd () {
      if (!this.route.links.length) return this.routeFlow?.source
      return this.linkById.get(this.route.links[this.route.links.length - 1])?.target
    },
    routeComplete () { return !!this.routeFlow && this.route.links.length > 0 && this.routeEnd === this.routeFlow.target },
    isDependency () { return this.workspace === 'Dependencies' || (this.workspace === 'Network' && this.networkMode === 'Dependency') },
    ownerId () { return this.isDependency ? this.dependency.dependent : this.relation.subject },
    ownerTitle () { return this.isDependency ? 'Dependent instance' : this.relationRules[this.relation.relation].left },
    memberTitle () { return this.isDependency ? 'Required instance' : this.relationRules[this.relation.relation].right },
    ownerChoices () {
      const allowed = this.relationRules[this.relation.relation].sources
      if (this.isDependency) {
        const saved = new Set((this.state?.dependencies || []).map(d=>d.dependent))
        return this.entities.filter(e=>this.selectableEntities.includes(e) || saved.has(e.id)).sort(this.byLabel)
      }
      return this.entities.filter(e=>e.types.some(t=>allowed.includes(t))).sort(this.byLabel)
    },
    relationRules () {
      const schema=this.state?.catalog.propertyRanges || {}
      return Object.fromEntries(Object.entries(this.relationLabels).map(([p,labels])=>[
        p,{...labels,sources:[schema[p]?.domain],targets:[schema[p]?.range]}
      ]))
    },
    relationshipOptions () {
      return Object.fromEntries(Object.entries(this.relationRules).filter(([,rule])=>this.workspace!=='Relationships' || rule.endpoint!=='target'))
    },
    endpointSide () { return !this.isDependency && this.relationRules[this.relation.relation].endpoint },
    editableRelations () {
      const endpoints=[]
      for (const item of [...this.links,...this.flows]) for (const side of ['source','target']) {
        if (item[side]) endpoints.push({subject:item.id,relation:this.endpointProperty(item.type,side),object:item[side]})
      }
      return [...(this.state?.relations || []),...endpoints]
    },
    memberRows () {
      if (!this.ownerId) return []
      const rule = this.relationRules[this.relation.relation]
      const owner=this.entities.find(e=>e.id===this.ownerId)
      const property=this.relation.relation
      const allowed = this.isDependency ? this.selectableEntities : this.entities.filter(e=>
        ['usesCommunicationMedium','usesCommunicationChannelType'].includes(property)
          ? this.matchesMedia(owner?.catalog?.asserted || [],property,e)
          : e.types.some(t=>rule.targets.includes(t)))
      const records = this.isDependency
        ? (this.state?.dependencies || []).filter(d=>d.dependent===this.ownerId && d.dependencyType===this.dependency.type)
        : this.editableRelations.filter(r=>r.subject===this.ownerId && r.relation===this.relation.relation)
      const excluded=this.endpointSide && owner?.[this.endpointSide==='target' ? 'source' : 'target']
      const rows = []
      const saved = new Set(records.map(r=>this.isDependency ? r.required : r.object))
      for (const item of this.entities.filter(e=>e.id!==excluded && e.id!==this.ownerId && (allowed.includes(e) || saved.has(e.id)))) {
        const matched = records.filter(r=>(this.isDependency ? r.required : r.object)===item.id)
        for (const record of matched.length ? matched : [null]) rows.push({item,record,key:record?.id || item.id})
      }
      return rows.sort((a,b)=>Number(!!b.record)-Number(!!a.record) || this.byLabel(a.item,b.item) || a.key.localeCompare(b.key))
    },
    networkItems () {
      if (this.networkMode!=='Route') return this.entities
      const ids=new Set([...this.nodes,...this.links].map(e=>e.id))
      return this.entities.filter(e=>ids.has(e.id))
    },
    palette () { const q=this.paletteFilter.trim().toLowerCase(); return this.networkItems.filter(e=>e.catalog && !this.positions[e.id] && (e.label+' '+e.type).toLowerCase().includes(q)).sort(this.byLabel) },
    connectedItems () {
      const ids=new Set()
      if (this.networkMode==='Route') {
        for (const flow of this.routeFlow ? [this.routeFlow] : this.flows) {
          for (const route of flow.routes) {
            ids.add(flow.id)
            for (const hop of route.hops) ids.add(hop.link)
          }
        }
        return ids
      }
      const source=this.graphSource
      const target=this.connectionMode ? this.connectionDraft.target : this.graphTarget
      const add=(a,b,id)=>{
        if (!a || !b || (source && source!==a) || (target && target!==b)) return
        ids.add(a); ids.add(b)
        if (id) ids.add(id)
      }
      if (this.connectionMode) {
        for (const item of this.networkMode==='Link' ? this.links : this.flows) add(item.source,item.target,item.id)
      } else if (this.networkMode==='Dependency') {
        for (const d of this.state?.dependencies || []) if (d.dependencyType===this.dependency.type) add(d.dependent,d.required)
      } else {
        for (const r of this.editableRelations) if (r.relation===this.relation.relation) add(r.subject,r.object)
      }
      return ids
    },
    networkDetails () { return this.entities.filter(e=>e.catalog && e.id===this.networkInspection) },
    pressPoint () {
      const drag = this.draggingGraph
      if (!drag || !this.$refs.networkCanvas) return null
      const point = drag.anchor || this.svgPoint({clientX:drag.clientX,clientY:drag.clientY})
      return {x:point.x,y:point.y,r:13/this.$refs.networkCanvas.getScreenCTM().a}
    },
    savedEvent () { return this.events.find(ev=>ev.id===this.incident.id) },
    simulationItems () {
      const operationalTypes=this.state?.eventTargetTypes?.UnusualBehavior || []
      return this.entities.filter(e=>e.catalog && (e.id===this.savedEvent?.target || e.types.some(t=>operationalTypes.includes(t))))
    },
    boardItems () { return (this.simulating ? this.simulationItems : this.networkItems).filter(e=>e.catalog && this.canvasPositions[e.id]) },
    graphSource () {
      if(this.networkMode==='Route') return this.routeEnd
      if(this.connectionMode) return this.connectionDraft.source
      return this.ownerId
    },
    networkHint () {
      if (this.networkMode === 'Route') {
        if (!this.routeFlow) return 'Choose a data flow in the Data route form to see its source and destination.'
        if (!this.routeFlow.source || !this.routeFlow.target) return 'Set both endpoints of this data flow in Flow mode before adding hops.'
        if (this.routeComplete) return 'Destination reached. Save the route in the form.'
        if (this.route.links.length >= 30) return 'The route has reached the 30-hop limit. Undo a hop to change the path.'
        if (!this.links.some(l=>this.graphEligible(l))) return 'No further link with both endpoints is available from '+this.labelFor(this.routeEnd)+'. Edit the links in Link mode or change the path.'
        return 'Select a highlighted communication link leaving '+this.labelFor(this.routeEnd)+'.'
      }
      if (this.connectionMode) {
        if (this.connectionDraft.id) return 'Edit the selected '+this.networkMode.toLowerCase()+' here. Select an endpoint again to clear it.'
        if (!this.connectionDraft.source) return 'Select an existing '+this.networkMode.toLowerCase()+' to edit it, or choose a source node for a new connection.'
        return this.connectionDraft.target ? 'Name the '+this.networkMode.toLowerCase()+' and save it, or choose another endpoint.' : 'Select a target node. Dashed green outlines mark selectable targets.'
      }
      if (!this.ownerId) return 'Select the '+this.ownerTitle.toLowerCase()+' on the canvas.'
      return this.graphTarget ? 'Use the form to edit this connection or choose another endpoint.' : 'Select a target. Blue fill marks existing connections.'
    },
    boardEdges () {
      const edges=[]
      const visible=this.simulating ? new Set(this.boardItems.map(e=>e.id)) : null
      const add=(key,kind,from,to,label,record,chosen=false)=>{
        if (visible && (!visible.has(from) || !visible.has(to))) return
        const a=this.canvasPositions[from], b=this.canvasPositions[to]
        if(!a || !b || (a.x===b.x && a.y===b.y)) return
        const dx=b.x-a.x,dy=b.y-a.y
        const cut=Math.min(0.42,68/Math.max(1,Math.abs(dx)),20/Math.max(1,Math.abs(dy)))
        const x=(a.x+b.x)/2, y=(a.y+b.y)/2
        const bend=kind==='dependency' ? -22 : kind==='relationship' ? 22 : 0
        edges.push({key,kind,label,record,chosen,x,y:y+bend/2-3,path:'M '+(a.x+dx*cut)+' '+(a.y+dy*cut)+' Q '+x+' '+(y+bend)+' '+(b.x-dx*cut)+' '+(b.y-dy*cut)})
      }
      if (this.simulating) {
        for (const e of [...this.links,...this.flows]) {
          for (const side of ['source','target']) add(e.id+side,'endpoint',e.id,e[side],this.endpointProperty(e.type,side),e)
          if (e.cable) add(e.id+'cable','support',e.id,e.cable,'carriedByCableSegment',this.entities.find(n=>n.id===e.cable))
        }
        for (const r of this.state?.relations || []) add([r.subject,r.relation,r.object].join('|'),'relationship',r.subject,r.object,r.relation,this.entities.find(e=>e.id===r.object))
        for (const d of this.state?.dependencies || []) add(d.id,'dependency',d.dependent,d.required,d.dependencyType,d)
      } else if (this.networkMode==='Flow') {
        for (const flow of this.flows) {
          add(flow.id+'-source','flow',flow.source,flow.id,flow.label,flow)
          add(flow.id+'-target','flow',flow.id,flow.target,flow.label,flow)
        }
      } else if (this.networkMode==='Route' || this.networkMode==='Link') {
        const isRoute = this.networkMode==='Route'
        for (const link of this.links) {
          const active=isRoute && this.route.links.includes(link.id)
          if (isRoute && !active && !this.graphEligible(link) && (this.route.id || !this.connectedItems.has(link.id))) continue
          const kind=isRoute ? 'route' : 'link'
          add(link.id+'-in',kind,link.source,link.id,link.label,link,active)
          add(link.id+'-out',kind,link.id,link.target,link.label,link,active)
        }
      } else if (this.networkMode==='Relationship') {
        for (const r of this.editableRelations) add([r.subject,r.relation,r.object].join('|'),'relationship',r.subject,r.object,r.relation,r)
      } else {
        for (const d of this.state?.dependencies || []) add(d.id,'dependency',d.dependent,d.required,d.label,d)
      }
      return edges
    },
    catalogEndpoints () { return ['CommunicationLink','DataFlow'].includes(this.entity.type) && this.workspace==='Catalog' },
    sortedNodes () { return [...this.nodes].sort(this.byLabel) },
    submitLabel () { return this.workspace==='Network' ? (this.connectionMode ? (this.connectionDraft.id ? 'Save changes' : 'Create '+this.networkMode.toLowerCase()) : 'Save route') : this.editing ? 'Save changes' : 'Create instance' },
    canSubmit () {
      if (this.workspace==='Catalog' && this.invalidMedia.length) return false
      if(this.workspace==='Network' && this.networkMode==='Route') return this.routeComplete && this.route.label.trim() && Number.isInteger(this.route.priority) && this.route.priority>=1 && this.route.priority<=999
      const draft=this.workspace==='Network' && this.connectionMode ? this.connectionDraft : this.entity
      if (!draft.label.trim()) return false
      if (this.workspace==='Catalog' && !this.catalogEndpoints) return true
      if (this.workspace!=='Catalog' && !(this.workspace==='Network' && this.connectionMode)) return false
      return ['source','target'].every(side=>draft[side] ? this.nodes.some(n=>n.id===draft[side]) : !!draft.id)
        && (!draft.source || draft.source!==draft.target)
    },
    selectableEntities () { return this.entities.filter(e => !['NetworkDependency', 'CommunicationRoute', 'DataFlow'].includes(e.type)) },
    nodes () { return this.state?.nodes || [] },
    cables () { return this.state?.cables || [] },
    links () { return this.state?.links || [] },
    flows () { return this.state?.flows || [] },
    networks () { return this.state?.networks || [] },
    domains () { return this.state?.domains || [] },
    events () { return this.state?.events || [] },
    eventsByTarget () {
      const byTarget = new Map()
      for (const event of this.events) {
        if (!byTarget.has(event.target)) byTarget.set(event.target, [])
        byTarget.get(event.target).push(event)
      }
      return byTarget
    },
    eventTypes () { return this.state?.eventTypes || [] },
    affectedEntities () { return this.state?.affectedEntities || [] },
    unreachableNodes () { return this.state?.unreachableNodes || [] },
    alerts () { return this.state?.alerts || [] },
    selected () { return this.entities.find(e => e.id === this.selectedId) },
    memberships () {
      const map=new Map()
      for (const r of this.state?.relations || []) {
        if (!['hasNode','hasLink'].includes(r.relation)) continue
        if (!map.has(r.object)) map.set(r.object,[])
        map.get(r.object).push(r.subject)
      }
      return map
    },
    selectedEvents () { return this.eventsByTarget.get(this.selectedId) || [] },
    selectedOperationalEvent () { return this.selected && this.operationalEvent(this.selected) },
    selectedLinkIssues () { return this.linkIssues(this.linkById.get(this.selectedId)) },
    filteredVehicles () { return (this.state?.vehicles || []).filter(e => !this.domainFilter || e.operatingDomains.includes(this.domainFilter)) },
    eligibleTargetIds () {
      const types=this.state?.eventTargetTypes?.[this.incident.type] || []
      return new Set(this.simulationItems.filter(e=>e.types.some(t=>types.includes(t)) || (e.id===this.savedEvent?.target && this.incident.type===this.savedEvent.type)).map(e=>e.id))
    },
    historicalTargets () { return new Set(this.events.map(ev=>ev.target)) },
    canvasPositions () { return this.simulating ? this.simulationPositions : this.positions }
  },
  watch: {
    workspace (current,previous) { if (this.fullscreenPanel==='networkPanel' && !this.simulating && current!=='Network') document.exitFullscreen(); this.pairedDraft=null; if(current==='Relationships' && this.relationRules[this.relation.relation].endpoint==='target') this.relation.relation=this.relation.relation.replace('Target','Source'); if (previous==='Network') this.releaseUnconnected(); this.graphTarget=''; if (this.dependencyEdit) this.finishDependencyEdit() },
    previewKey () { this.refreshPreview() },
    conceptFilter (value) { if (value.trim()) this.collapsedGroups={} }
  },
  methods: {
    async confirmChange (message) {
      if (this.confirmMessage) return false
      this.confirmMessage=message
      const trigger=document.activeElement
      try {
        await this.$nextTick()
        await this.bootstrapReady
        const el=this.$refs.confirmDialog
        const modal=window.bootstrap.Modal.getOrCreateInstance(el)
        return await new Promise(resolve=>{
          this.confirmAccepted=false
          el.addEventListener('shown.bs.modal',()=>this.$refs.cancelConfirm?.focus(),{once:true})
          el.addEventListener('hidden.bs.modal',()=>{modal.dispose();resolve(this.confirmAccepted);trigger?.focus()},{once:true})
          modal.show()
        })
      } catch { this.error='The confirmation dialog could not be opened.'; return false }
      finally { this.confirmMessage='' }
    },
    acceptConfirmation () {
      this.confirmAccepted=true
      window.bootstrap.Modal.getInstance(this.$refs.confirmDialog)?.hide()
    },
    matchesMedia (types,property,item) {
      const groups=types.map(t=>this.state.catalog.mediaTargets[t]?.[property]).filter(Boolean)
      return !!item.catalog && groups.length>0 && groups.every(group=>group.some(t=>item.types.includes(t)))
    },
    byLabel (a,b) { return a.label.localeCompare(b.label,'en',{numeric:true,sensitivity:'base'}) || a.id.localeCompare(b.id) },
    choosePaired (id) {
      this.pairedDraft=id ? this.itemDraft(this.entities.find(e=>e.id===id)) : null
    },
    async savePaired () {
      const draft=this.pairedDraft
      const saved=this.entities.find(e=>e.id===draft.id)
      if ((saved.source && !draft.source || saved.target && !draft.target) && !await this.confirmChange('Remove the cleared endpoint assignments?')) return
      if (await this.act('catalog/update',draft,'Endpoints saved.')) this.choosePaired(draft.id)
    },
    selectOwner (id) {
      this.pairedDraft=null
      if(this.isDependency) this.dependency.dependent=id
      else this.relation.subject=id
      this.graphTarget=''; if (this.dependencyEdit) this.finishDependencyEdit()
    },
    async toggleMember (row,event) {
      if(event) event.target.checked=!!row.record
      if(this.busy || !this.ownerId) return
      const subject=this.ownerId, object=row.item.id
      if (this.endpointSide) {
        const draft=this.itemDraft(this.entities.find(e=>e.id===subject))
        draft[this.endpointSide]=row.record ? '' : object
        await this.act('catalog/update',draft,'Endpoint updated.')
        return
      }
      if(row.record) {
        const dep=this.isDependency
        const label=dep ? row.record.label : this.labelFor(subject)+' → '+row.item.label
        if(!await this.confirmChange('Remove '+(dep?'dependency':'relationship')+' “'+label+'”?')) return
        const result = await this.act('catalog/unlink',{id:subject,subject:dep?row.record.id:subject,
          object:dep?subject:object,predicate:'https://www.w3id.org/SOCNO#'+(dep?'dependentEntity':this.relation.relation),confirmed:true},'Connection removed.')
        if (result && dep && this.dependencyEdit?.id===row.record.id) this.finishDependencyEdit()
      } else if(this.isDependency) {
        await this.act('dependencies',{ifAbsent:true,dependent:subject,required:object,type:this.dependency.type,mandatory:this.dependency.mandatory,
          label:this.dependency.label.trim() || (this.labelFor(subject)+' depends on '+row.item.label).slice(0,120)},'Dependency saved.')
      } else await this.act('relations',{subject,object,relation:this.relation.relation},'Relationship saved.')
    },
    startDependencyEdit (d) {
      this.dependency={dependent:d.dependent,required:d.required,type:d.dependencyType,label:d.label,mandatory:d.mandatory}
      this.dependencyEdit={id:d.id,label:d.label,type:d.dependencyType,mandatory:d.mandatory}
    },
    finishDependencyEdit () {
      this.dependencyEdit=null
      this.dependency.label=''
      this.dependency.mandatory=true
      this.dependency.required=''
    },
    async updateDependency () {
      if(this.dependencyEdit && this.dependency.label.trim() && await this.act('dependencies',{...this.dependency,id:this.dependencyEdit.id,original:this.dependencyEdit},'Dependency updated.')) this.finishDependencyEdit()
    },
    selectFlow (id) {
      this.route.flow=id; this.loadRoute('')
      if (this.routeFlow) this.fitNetwork()
    },
    showOutgoingLinks () {
      this.ensurePlaced(this.routeFlow.source)
      this.ensurePlaced(this.routeFlow.target)
      for (const link of this.links.filter(l=>l.source===this.routeEnd)) this.ensurePlaced(link.id)
    },
    loadRoute (id) {
      this.networkInspection=''
      const r=this.routeFlow?.routes.find(r=>r.id===id)
      this.route={flow:this.route.flow,id:r?.id || '',label:r?.label || '',priority:r?.priority || 2,links:r?r.hops.map(h=>h.link):[],
        original:r ? {label:r.label,priority:r.priority,links:r.hops.map(h=>h.link)} : null}
      for(const link of this.route.links) this.ensurePlaced(link)
      if (this.routeFlow) this.showOutgoingLinks()
    },
    undoRouteFrom (index) {
      this.route.links.splice(index)
      this.networkInspection=''
      this.showOutgoingLinks()
    },
    setNetworkMode (mode) { if (this.networkMode!==mode) { this.releaseUnconnected(); this.networkInspection='' } this.networkMode=mode; this.graphTarget='';if (this.dependencyEdit) this.finishDependencyEdit() },
    shortLabel (label) { return label.length>22 ? label.slice(0,21)+'…' : label },
    initBoard () {
      if (!this.state) return
      const firstLoad = !this.boardInitialized
      if (firstLoad) {
        this.boardInitialized=true
        try {
          const cached=JSON.parse(localStorage.getItem('socno.network.positions') || '{}')
          for (const e of this.entities) {
            if (e.catalog && this.hasInstanceConnection(e) && Number.isFinite(cached?.[e.id]?.x) && Number.isFinite(cached[e.id].y)) this.positions[e.id]=cached[e.id]
          }
        } catch {}
      }
      const existing=new Set(this.entities.filter(e=>e.catalog).map(e=>e.id))
      for (const id of Object.keys(this.positions)) if (!existing.has(id)) delete this.positions[id]
      for (const e of this.entities) {
        if (e.catalog && this.hasInstanceConnection(e) && !this.positions[e.id]) this.ensurePlaced(e.id)
      }
      if (this.simulating) this.prepareSimulationBoard()
      if (firstLoad) this.fitNetwork()
    },
    releaseUnconnected () {
      const released=new Set(this.entities.filter(e=>e.catalog && this.positions[e.id] && !this.hasInstanceConnection(e)).map(e=>e.id))
      if (!released.size) return
      for (const id of released) delete this.positions[id]
      if (released.has(this.networkInspection)) this.networkInspection=''
      if (released.has(this.route.flow)) this.selectFlow('')
      for (const draft of Object.values(this.networkDrafts)) {
        for (const side of ['source','target']) if (released.has(draft[side])) draft[side]=''
      }
      if (released.has(this.relation.subject)) this.relation.subject=''
      if (released.has(this.dependency.dependent)) this.dependency.dependent=''
      if (released.has(this.graphTarget)) this.graphTarget=''
      this.rememberBoard()
    },
    hasInstanceConnection (e) { return e.references.some(r=>r.graph==='urn:socno:instances' && r.subject!==r.object) },
    rememberBoard () { try { localStorage.setItem('socno.network.positions',JSON.stringify(this.positions)) } catch {} },
    prepareSimulationBoard () {
      for (const e of this.simulationItems) if (!this.simulationPositions[e.id]) {
        this.ensurePlaced(e.id,this.positions[e.id],this.simulationPositions)
      }
    },
    ensurePlaced (id,point,layout=this.positions) {
      if(!id || !this.entities.some(e=>e.id===id)) return
      if(layout[id] && !point) return
      const link=this.linkById.get(id)
      if(link) {
        this.ensurePlaced(link.source,null,layout);this.ensurePlaced(link.target,null,layout)
        const a=layout[link.source], b=layout[link.target]
        if(!point && a && b) {
          point={x:(a.x+b.x)/2,y:(a.y+b.y)/2+45}
          while(Object.values(layout).some(p=>Math.abs(p.x-point.x)<148 && Math.abs(p.y-point.y)<48)) point.y+=54
        }
      }
      if (!point) {
        const occupied=Object.values(layout)
        let i=0
        do { point={x:105+(i%5)*185,y:70+Math.floor(i/5)*100}; i++ }
        while (occupied.some(p=>Math.abs(p.x-point.x)<152 && Math.abs(p.y-point.y)<55))
      }
      layout[id]=point
    },
    placeInstance (id,point) {
      this.ensurePlaced(id,point)
      if(!point) this.fitNetwork()
      this.rememberBoard()
    },
    startPaletteDrag (event,id) { event.dataTransfer.setData('application/x-socno-instance',id);event.dataTransfer.effectAllowed='copy' },
    svgPoint (event) {
      const svg=this.$refs.networkCanvas, p=svg.createSVGPoint()
      p.x=event.clientX;p.y=event.clientY
      return p.matrixTransform(svg.getScreenCTM().inverse())
    },
    dropInstance (event) {
      const id=event.dataTransfer.getData('application/x-socno-instance')
      if(this.simulating || this.positions[id] || !this.entities.some(e=>e.catalog && e.id===id)) return
      const {x,y}=this.svgPoint(event);this.placeInstance(id,{x,y})
    },
    fitNetwork () {
      const pts=this.boardItems.map(e=>this.canvasPositions[e.id])
      if(!pts.length) {this.camera=[0,0,920,460];return}
      const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y)
      this.camera=[Math.min(...xs)-95,Math.min(...ys)-55,Math.max(...xs)-Math.min(...xs)+190,Math.max(160,Math.max(...ys)-Math.min(...ys)+110)]
    },
    async toggleFullscreen () {
      try {
        if (document.fullscreenElement) await document.exitFullscreen()
        else await this.$refs.fullscreenRoot.requestFullscreen()
      } catch (err) { this.error=err.message }
    },
    syncFullscreen () {
      this.overlayCollapsed=false
      const element=document.fullscreenElement
      this.fullscreenPanel=element===this.$refs.fullscreenRoot ? (this.tab==='topology' ? 'topologyPanel' : 'networkPanel') : ''
      this.$nextTick(()=>{ this.cy?.resize() })
    },
    wheelCanvas (event,topology) {
      const unit=event.deltaMode===1 ? 16 : event.deltaMode===2 ? event.currentTarget.clientHeight : 1
      const dy=event.deltaY*unit
      const dx=event.deltaX*unit
      const zoom=dy!==0 && (!event.shiftKey || event.ctrlKey || event.metaKey)
      const horizontal=event.shiftKey && !dx
      const panX=horizontal ? dy : dx, panY=horizontal ? 0 : dy
      const factor=Math.exp(Math.max(-1,Math.min(1,dy*0.002)))
      if (topology) {
        if (!this.cy) return
        if (zoom) {
          const rect=event.currentTarget.getBoundingClientRect()
          this.cy.zoom({level:this.cy.zoom()/factor,renderedPosition:{x:event.clientX-rect.left,y:event.clientY-rect.top}})
        } else this.cy.panBy({x:-panX,y:-panY})
        return
      }
      const [x,y,w,h]=this.camera
      const scale=this.$refs.networkCanvas.getScreenCTM().a
      if (zoom) {
        const p=this.svgPoint(event)
        const ratio=Math.max(100,Math.min(50000,w*factor))/w
        this.camera=[p.x+(x-p.x)*ratio,p.y+(y-p.y)*ratio,w*ratio,h*ratio]
      } else this.camera=[x+panX/scale,y+panY/scale,w,h]
    },
    beginPan (e) {
      if ((e.button!==0 && e.button!==1) || (e.button===0 && e.target.closest('.net-edge'))) return
      e.preventDefault()
      this.$refs.networkCanvas.setPointerCapture(e.pointerId)
      this.draggingGraph={anchor:this.svgPoint(e),pointer:e.pointerId,button:e.button,moved:false,clientX:e.clientX,clientY:e.clientY,screenX:e.clientX,screenY:e.clientY,camera:[...this.camera],scale:this.$refs.networkCanvas.getScreenCTM().a}
    },
    beginNodeDrag (e,id) {
      if (e.button===1) { this.beginPan(e); return }
      if(e.button!==0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      const p=this.svgPoint(e),pos=this.canvasPositions[id]
      this.draggingGraph={id,pointer:e.pointerId,clientX:e.clientX,clientY:e.clientY,screenX:e.clientX,screenY:e.clientY,dx:pos.x-p.x,dy:pos.y-p.y,moved:false}
    },
    moveNetworkPointer (e) {
      const d=this.draggingGraph
      if(!d || d.pointer!==e.pointerId) return
      d.clientX=e.clientX; d.clientY=e.clientY
      const dx=e.clientX-d.screenX,dy=e.clientY-d.screenY
      if(!d.moved && Math.hypot(dx,dy)<4) return
      d.moved=true
      if(!d.id) {const [x,y,w,h]=d.camera;this.camera=[x-dx/d.scale,y-dy/d.scale,w,h];return}
      const p=this.svgPoint(e);this.canvasPositions[d.id]={x:p.x+d.dx,y:p.y+d.dy}
    },
    endNetworkPointer (e) {
      const d=this.draggingGraph
      if(!d || d.pointer!==e.pointerId) return
      this.draggingGraph=null
      if (d.id) {
        if (d.moved) { if (!this.simulating) this.rememberBoard() }
        else this.pickGraphItem(this.entities.find(n=>n.id===d.id))
      } else if (!d.moved && d.button===0 && !this.busy) {
        if (this.simulating) { this.openEvent(); return }
        this.networkInspection=''
        if (this.networkMode==='Route') this.selectFlow('')
        else if (this.connectionMode) {
          this.clearNetworkConnection()
        } else this.selectOwner('')
      }
    },
    chooseEndpoint (side) {
      if (this.connectionMode) this.connectionDraft[side]=''
      else {
        if (this.dependencyEdit) this.finishDependencyEdit()
        if (side==='target') this.graphTarget=''
        else if (this.isDependency) this.dependency.dependent=''
        else this.relation.subject=''
      }
    },
    graphEligible (e) {
      if (this.networkMode==='Route') {
        const link=this.linkById.get(e.id)
        return !!(this.routeFlow?.source && this.routeFlow.target && link?.target && link.source===this.routeEnd &&
          !this.routeComplete && this.route.links.length<30 && !this.route.links.includes(e.id))
      }
      if (this.connectionMode) {
        const {source,target}=this.connectionDraft
        return this.isNodeType(e.type) && !(source && target) && e.id!==source && e.id!==target
      }
      if (!this.ownerId) return e.id!==this.graphTarget && this.ownerChoices.some(n=>n.id===e.id)
      return !this.graphTarget && this.memberRows.some(r=>r.item.id===e.id)
    },
    editorStyle (e) {
      const source=this.graphSource
      const target=this.connectionMode ? this.connectionDraft.target : this.graphTarget
      const selected=e.id===this.networkInspection || e.id===source || e.id===target ||
        (this.networkMode==='Route' && this.routeSelection.has(e.id)) ||
        (this.connectionMode && e.id===this.connectionDraft.id)
      if (selected) return 'net-selected'
      return {
        'net-connected':this.connectedItems.has(e.id),
        'net-available':this.graphEligible(e) || (this.connectionMode && e.type===this.connectionDraft.type)
      }
    },
    simulationStyle (e) {
      const selected=this.incident.target
      return {'event-selected':selected===e.id,'event-eligible':!selected && this.eligibleTargetIds.has(e.id),'event-history':!selected && !this.incident.id && this.historicalTargets.has(e.id)}
    },
    pickGraphItem (e) {
      if(!e) return
      if (this.simulating) {
        if (!this.busy && this.eligibleTargetIds.has(e.id)) this.incident.target=this.incident.target===e.id ? '' : e.id
        return
      }
      if (this.busy) { this.networkInspection=e.id; return }
      if (this.networkMode==='Route') {
        const hop=this.route.links.lastIndexOf(e.id)
        if (hop>=0) {
          this.undoRouteFrom(hop)
          return
        }
      } else {
        const target=this.connectionMode ? this.connectionDraft.target : this.graphTarget
        if (e.id===this.graphSource || e.id===target) {
          this.chooseEndpoint(e.id===this.graphSource ? 'source' : 'target')
          if (this.networkInspection===e.id) this.networkInspection=''
          return
        }
      }
      this.networkInspection=e.id
      if (this.connectionMode && e.type===this.connectionDraft.type && e.catalog) {
        this.networkDrafts[this.networkMode]=this.itemDraft(e)
        return
      }
      if(!this.graphEligible(e)) return
      if (this.networkMode==='Route') {
        this.route.links.push(e.id)
        this.showOutgoingLinks()
      }
      else if(this.connectionMode) {
        if(!this.connectionDraft.source) this.connectionDraft.source=e.id
        else this.connectionDraft.target=e.id
      } else if(!this.ownerId) {
        if (this.isDependency) this.dependency.dependent=e.id
        else this.relation.subject=e.id
      }
      else {this.graphTarget=e.id;if (this.dependencyEdit) this.finishDependencyEdit()}
    },
    pickGraphEdge (edge) {
      if(this.busy) return
      if (this.simulating) { this.pickGraphItem(edge.record); return }
      if (edge.kind==='route') {
        const link=edge.record
        this.networkInspection=link.id
        if (this.graphEligible(link) || this.route.links.includes(link.id)) this.pickGraphItem(link)
        return
      }
      if(['flow','link'].includes(edge.kind)) {this.pickGraphItem(edge.record);return}
      const r=edge.record
      if(edge.kind==='relationship') {
        this.setNetworkMode('Relationship');this.relation.relation=r.relation;this.selectOwner(r.subject);this.graphTarget=r.object
      } else {
        this.setNetworkMode('Dependency');this.dependency.type=r.dependencyType;this.selectOwner(r.dependent);this.graphTarget=r.required;this.startDependencyEdit(r)
      }
    },
    endpointProperty (type,side) { return (type==='DataFlow' ? 'flow' : 'link') + (side==='source' ? 'SourceNode' : 'TargetNode') },
    words (value) { return (value || '').replace(/([a-z])([A-Z])/g, '$1 $2') },
    instancesOf (type) { return this.entities.filter(e => e.catalog && e.types.includes(type)) },
    familyFor (type) { return Object.keys(this.state?.catalog?.groups || {}).find(root => this.state.catalog.groups[root].includes(type)) },
    blankDraft (type) { return { type, label:'', description:'', mediaRelations:{usesCommunicationChannelType:[],usesCommunicationMedium:[]}, networks:[], source:'', target:'', cable:'', extraTypes:[],
      properties:{hasNetworkRole:[], supportsOperatingDomain:type === 'Buoy' ? ['SurfaceDomain'] : [], supportsControlMode:[]} } },
    selectConcept (type) { this.editing = null; this.concept = type; this.inspectedInstance = ''; if (!this.drafts[type]) this.drafts[type] = this.blankDraft(type) },
    requiredValue (p,v) { return [this.entity.type,...this.entity.extraTypes].some(t => this.state.catalog.inherited[t]?.[p]?.includes(v)) },
    toggleValue (p,v) { const a = this.entity.properties[p]; this.entity.properties[p] = a.includes(v) ? a.filter(x => x !== v) : [...a,v] },
    changeEditClass () {
      this.entity.extraTypes = this.entity.extraTypes.filter(t => t !== this.entity.type)
      if (!this.classificationFields.some(f => f.key === 'supportsControlMode')) this.entity.properties.supportsControlMode = []
    },
    async refreshPreview () {
      const key = this.previewKey
      if (!key) return
      this.previewText = 'Checking ontology…'
      try {
        const {types} = await this.request('catalog/preview','POST',JSON.parse(key))
        if (key !== this.previewKey) return
        const inferred = types.filter(t => t !== this.entity.type && !this.entity.extraTypes.includes(t))
        this.previewText = inferred.map(this.words).join(', ') || 'No additional classes.'
      } catch (err) { if (key === this.previewKey) this.previewText = err.message }
    },
    itemDraft (item) {
      const c = item.catalog
      const asserted = c.asserted.filter(t => this.createTypes.includes(t))
      const type = asserted[0] || item.type
      const draft = this.blankDraft(type)
      Object.assign(draft,{id:item.id,revision:c.revision,label:item.label,description:item.description,
        source:item.source || '',target:item.target || '',cable:item.cable || '',networks:[...c.networks],
        extraTypes:asserted.slice(1).filter(t => this.familyFor(t)===this.familyFor(type)), witnesses:c.witnesses, mediaRelations:{...draft.mediaRelations,...c.mediaRelations},
        properties:Object.fromEntries(Object.entries(c.properties).map(([p,v]) => [p,[...v]]))})
      if (this.isNodeType(type)) {
        const roles = asserted.flatMap(t => this.state.catalog.inherited[t]?.hasNetworkRole || [])
        draft.properties.hasNetworkRole = [...new Set([...draft.properties.hasNetworkRole,...roles])]
        draft.type = 'NetworkNode'
        draft.extraTypes = asserted.filter(t => t !== 'NetworkNode' && !this.state.catalog.inherited[t]?.hasNetworkRole?.length)
      }
      return draft
    },
    editItem (item) {
      if (this.tab==='topology' || this.workspace==='Network') {
        if (this.tab==='topology') this.changeTab('entities')
        this.workspace='Catalog'; this.selectConcept(item.type); this.inspectedInstance=item.id
      }
      this.editing=this.itemDraft(item)
      this.$nextTick(() => this.$refs.catalogForm?.querySelector('input[maxlength]')?.focus())
    },
    async deleteItem (item) {
      if (item.references.length || !await this.confirmChange('Permanently delete “' + item.label + '” from the catalog?')) return
      if (await this.act('catalog/delete',{id:item.id,revision:item.catalog.revision,confirmed:true},'Instance deleted.')) {
        if (this.editing?.id === item.id) this.editing = null
        this.inspectedInstance = ''
      }
    },
    removalLabel (r) {
      if (r.graph !== 'urn:socno:instances') return ''
      const p = r.predicate.split('#').pop()
      if (['dependentEntity','requiredEntity'].includes(p)) return 'Remove dependency'
      if (['hopLink','hasCandidateRoute','hasActiveRoute'].includes(p)) return 'Remove configured route'
      return [...Object.keys(this.relationRules),'carriedByCableSegment','linkSourceNode','linkTargetNode','flowSourceNode','flowTargetNode'].includes(p) ? 'Disconnect' : ''
    },
    async unlinkItem (item,r) {
      const action = this.removalLabel(r)
      if (!action || !await this.confirmChange(action + ' “' + (r.routeLabel || (r.subjectLabel + ' → ' + r.objectLabel)) + '”?')) return
      await this.act('catalog/unlink',{id:item.id,subject:r.subject,predicate:r.predicate,object:r.object,confirmed:true},'Reference removed.')
    },
    browseNeighbor (id) {
      if (this.workspace === 'Network' && this.boardItems.some(e=>e.id===id)) { this.networkInspection=id; return }
      this.workspace = 'Catalog'
      const type = this.typeFor(id)
      if (!this.createTypes.includes(type)) { this.inspect(id); return }
      this.selectConcept(type)
      this.inspectedInstance = id
      this.$nextTick(() => this.$refs.inventory?.querySelector('details[open] > summary')?.focus())
    },
    submitWorkspace () {
      if (this.busy || !this.canSubmit) return
      if (this.workspace === 'Catalog') return this.saveEntity()
      if (this.networkMode === 'Route') return this.saveRoute()
      if (this.connectionMode) return this.saveNetworkConnection()
    },
    async request (path, method = 'GET', payload = null) {
      const options = { method, headers: { Accept: 'application/json' } }
      if (payload !== null) { options.headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(payload) }
      const response = await fetch('/api/socno/' + path, options)
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
      return data
    },
    async refresh () {
      const requestId = (this.refreshId || 0) + 1
      this.refreshId = requestId
      try {
        this.loading = true
        const state = await this.request('state')
        if (requestId !== this.refreshId) return
        if (!this.drafts[this.concept]) this.drafts[this.concept] = this.blankDraft(this.concept)
        this.state = state
        this.initBoard()
        this.error = ''
        if (this.tab === 'topology') await this.$nextTick(() => this.renderGraph())
      } catch (err) {
        if (requestId === this.refreshId) this.error = 'Fuseki/Node-RED: ' + err.message
      } finally { if (requestId === this.refreshId) this.loading = false }
    },
    async act (path, payload, message) {
      if (this.busy) return false
      try {
        this.busy = true; this.error = ''; this.notice = ''
        const result = await this.request(path, 'POST', payload)
        this.notice = message
        await this.refresh()
        return result
      } catch (e) { this.error = e.message; return false } finally { this.busy = false }
    },
    async reset () {
      if (!await this.confirmChange('Clear simulated events and reset all statuses? Your knowledge graph instances will be kept.')) return
      if (await this.act('reset', {}, 'Simulation reset. Your topology has been preserved.')) this.openEvent()
    },
    async restoreExample () {
      if (!await this.confirmChange('Replace the entire live knowledge graph with the example dataset? This removes your custom instances, connections, routes and simulation history.')) return
      if (!await this.act('restore-example',{confirmed:true},'Example knowledge graph restored.')) return
      this.resetScenarioEditor()
    },
    async exportScenario () {
      try {
        this.busy=true
        const {trig}=await this.request('scenario/export')
        const url=URL.createObjectURL(new Blob([trig],{type:'application/trig'}))
        const a=document.createElement('a'); a.href=url; a.download='socno-scenario.trig'; a.click()
        setTimeout(()=>URL.revokeObjectURL(url),30000)
      } catch (err) { this.error=err.message } finally { this.busy=false }
    },
    async importScenario (input) {
      const file=input.files[0]; input.value=''
      if (!file || !await this.confirmChange('Replace all live instances, routes and event history with the scenario from “'+file.name+'”?')) return
      try {
        if (await this.act('scenario/import',{trig:await file.text(),confirmed:true},'Scenario imported.')) this.resetScenarioEditor()
      } catch (err) { this.error=err.message }
    },
    resetScenarioEditor () {
      this.topologyNetwork=''
      this.drafts={[this.concept]:this.blankDraft(this.concept)}; this.editing=null; this.inspectedInstance=''; this.networkInspection=''
      this.selectFlow(''); this.relation.subject=''; this.dependency.dependent=''; this.finishDependencyEdit()
      this.networkDrafts={Link:this.blankDraft('CommunicationLink'),Flow:this.blankDraft('DataFlow')}; this.graphTarget=''; this.openEvent()
      this.selectedId=''; this.selectedFlowId=''; this.positions={}; this.simulationPositions={}; this.rememberBoard()
      this.boardInitialized=false; this.initBoard()
      if (this.tab==='topology') this.renderGraph()
    },
    async confirmRemovedAssignments (draft) {
      if (!draft.id) return true
      const saved=this.entities.find(item=>item.id===draft.id)
      if (!saved) return true
      const removed=['source','target','cable'].some(key=>saved[key] && !draft[key])
        || saved.catalog.networks.some(id=>!draft.networks.includes(id))
        || Object.entries(saved.catalog.mediaRelations || {}).some(([p,ids])=>ids.some(id=>!draft.mediaRelations?.[p]?.includes(id)))
      return !removed || await this.confirmChange('Remove the cleared assignments and save these changes?')
    },
    async saveEntity () {
      const draft = this.entity
      if (!await this.confirmRemovedAssignments(draft)) return
      if (await this.act(this.editing ? 'catalog/update' : 'entities', draft, this.editing ? 'Changes saved.' : 'Instance created.')) {
        if (this.editing === draft) this.editing = null
        else { draft.label = ''; draft.description = '' }
      }
    },
    async saveRoute () {
      const result = await this.act('routes',this.route,'Route saved.')
      if (result) this.loadRoute(result.id)
    },
    selectNetworkConnection (id) {
      if (!id) { this.clearNetworkConnection(); return }
      const item=this.entities.find(e=>e.id===id)
      if (item) {
        this.ensurePlaced(item.id)
        this.ensurePlaced(item.source)
        this.ensurePlaced(item.target)
        this.pickGraphItem(item)
        this.rememberBoard()
      }
    },
    clearNetworkConnection () {
      this.networkDrafts[this.networkMode]=this.blankDraft(this.connectionDraft.type)
      this.networkInspection=''
    },
    async saveNetworkConnection () {
      const mode=this.networkMode, draft=this.connectionDraft
      if (!await this.confirmRemovedAssignments(draft)) return
      const result=await this.act(draft.id ? 'catalog/update' : 'entities',draft,(mode==='Flow' ? 'Data flow' : 'Communication link')+(draft.id ? ' updated.' : ' created.'))
      if (result) {
        this.placeInstance(result.id)
        const saved=this.entities.find(e=>e.id===result.id)
        this.networkDrafts[mode]=draft.id && saved ? this.itemDraft(saved) : this.blankDraft(draft.type)
      }
    },
    openEvent (ev) {
      this.incident=ev ? {id:ev.id,type:ev.type,target:ev.target,description:ev.description,original:{type:ev.type,target:ev.target,description:ev.description}} : {id:'',type:'',target:'',description:'',original:null}
      if (this.simulating && ev) this.prepareSimulationBoard()
    },
    async deleteEvent () {
      const {id,original}=this.incident
      if (!id || !await this.confirmChange('Delete this event and recalculate the remaining history?')) return
      if (await this.act('events/delete',{id,original,confirmed:true},'Event deleted.')) this.openEvent()
    },
    async triggerEvent () {
      if (!this.eligibleTargetIds.has(this.incident.target)) return
      const result=await this.act('events',this.incident,this.incident.id ? 'Event updated.' : 'Event recorded.')
      if (result) this.openEvent(this.events.find(e=>e.id===result.id))
    },
    chooseAttackTarget (id) {
      this.openEvent(); this.incident.target = id
      const e = this.entities.find(x => x.id === id)
      if (e?.type === 'CableSegment') this.incident.type = 'CableCut'
      else if (e?.type === 'CommunicationLink') this.incident.type = 'LinkDisruption'
      else if (this.isNodeType(e?.type)) this.incident.type = 'NodeFailure'
      else this.incident.type = this.isPlatformType(e?.type) ? 'PhysicalDamage' : 'UnusualBehavior'
      this.changeTab('simulation')
    },
    changeTab (tab) {
      const keepFullscreen=this.fullscreenPanel && ['topology','simulation'].includes(this.tab) && ['topology','simulation'].includes(tab)
      if (tab!==this.tab && this.fullscreenPanel && !keepFullscreen) document.exitFullscreen()
      if (this.tab==='entities' && tab!==this.tab && this.workspace==='Network') this.releaseUnconnected()
      if (this.tab === 'topology' && tab !== 'topology' && this.cy) {
        clearInterval(this.flowTimer)
        this.cy.destroy()
        this.cy = null
        this.graphReady = false
      }
      if (this.simulating && tab!=='simulation' && this.networkCamera) this.camera=this.networkCamera
      if (!this.simulating && tab==='simulation') this.networkCamera=[...this.camera]
      this.tab = tab
      if (keepFullscreen) this.syncFullscreen()
      if (this.simulating) { this.simulationPositions={...this.positions}; this.prepareSimulationBoard(); this.fitNetwork() }
      if (tab === 'topology') this.$nextTick(() => this.renderGraph())
    },
    inspect (id) { this.selectedId = id; this.changeTab('topology') },
    labelFor (id) { return this.entities.find(e => e.id === id)?.label || id?.split('#').pop() || '–' },
    typeFor (id) { return this.entities.find(e => e.id === id)?.type || 'Entity' },
    formatDate (s) { return s ? new Date(s).toLocaleString('en-GB') : '–' },
    isNodeType (t) { return this.familyFor(t) === 'NetworkNode' },
    isPlatformType (t) { return this.familyFor(t) === 'Platform' },
    stateClass (s) { return s === 'Failed' ? 'socno-pill-failed' : s === 'Degraded' ? 'socno-pill-attention' : s === 'Operational' ? 'socno-pill-ok' : 'socno-pill-muted' },
    translateState (s) { return ({ Operational: 'Operational', Degraded: 'Degraded', Failed: 'Failed', UnknownCondition: 'Unknown' })[s] || '–' },
    flowClass (s) { return ({ primary: 'socno-pill-ok', backup: 'socno-pill-info', unreachable: 'socno-pill-failed' })[s] || '' },
    flowStatusName (s) { return ({ primary: 'Primary route', backup: 'On backup route', unreachable: 'Disconnected' })[s] || s },
    eventName (s) { return ({ CableCut: 'Cable cut', PhysicalDamage: 'Physical damage', Intrusion: 'Suspected intrusion', LinkDisruption: 'Link disruption', NodeFailure: 'Node failure', UnusualBehavior: 'Unusual behaviour (observation only)' })[s] || s },
    linkIssues (link) {
      if (!link || link.available) return []
      return link.reasons.map(reason => {
        const id = {'source node':link.source, 'target node':link.target, 'cable failure':link.cable, 'link state':link.id}[reason]
        const role = {'source node':'Source node', 'target node':'Target node', 'cable failure':'Supporting cable', 'link state':'Link'}[reason]
        const entity = this.entities.find(item => item.id === id)
        if (!entity) return role + ' missing'
        const cause = this.operationalEvent(entity)
        const required=this.state.dependencies.filter(d=>d.mandatory && d.dependent===id && this.unavailableRequirement(d.required))
        const dependencies=required.map(d=>this.labelFor(d.required)).join(', ')
        return role + ' unavailable · ' + entity.label + (cause ? ' · ' + this.eventName(cause.type) : '') +
          (dependencies ? ' · requires '+dependencies : '')
      })
    },
    unavailableRequirement (id) {
      return this.state.dependencyAffected.includes(id) || this.entities.some(e=>e.id===id && ['Failed','UnknownCondition'].includes(e.status))
    },
    flowExplanation (flow) {
      const active=flow.routes.find(r=>r.id===flow.activeRoute)
      const route=active ? 'Traffic uses '+active.label+' (priority '+active.priority+').' :
        flow.routes.length ? 'Every configured route is unavailable.' : 'No candidate route is configured.'
      const pair=this.state.reachability.find(p=>p.source===flow.source && p.target===flow.target)
      return route+' '+(pair ? (pair.reachable ? 'The destination is reachable through available directed links.' : 'No available directed path reaches this destination from the source.') : 'Reachability has not been evaluated for this endpoint pair.')
    },
    routeIssues (route) {
      const issues=[]
      if (!route.validOrder) issues.push('The hop list is empty, out of sequence or references a missing link.')
      else if (!route.connected) issues.push('Consecutive hops do not share the required endpoints.')
      if (route.hops.length && !route.endpointsMatch) issues.push('The route endpoints do not match the flow endpoints.')
      for (const hop of route.hops) {
        const link=this.linkById.get(hop.link)
        for (const reason of this.linkIssues(link)) issues.push('Hop '+hop.index+' · '+link.label+' — '+reason)
      }
      return issues
    },
    operationalEvent (entity) {
      const events = this.eventsByTarget.get(entity.id) || []
      return events.find(ev => ev.operational === entity.status && ev.result?.previous !== entity.status)
    },
    topologyEventLabel (entity) {
      const events = this.eventsByTarget.get(entity.id) || []
      if (!events.length) return {label:entity.label, eventKind:''}
      const names = [...new Set(events.map(ev => ev.type === 'UnusualBehavior' ? 'Unusual behaviour' : this.eventName(ev.type)))]
      const kind = events.some(ev => ev.operational) ? 'failure' : events.some(ev => ev.type === 'Intrusion') ? 'security' : 'observation'
      return {label:[entity.label, ...names].join('\n'), eventKind:kind}
    },
    incidentEffect (s) { return ({ CableCut: 'Operational State → Failed', PhysicalDamage: 'Operational State → Failed', Intrusion: 'Security State → SuspectedCompromise', LinkDisruption: 'Operational State → Failed', NodeFailure: 'Operational State → Failed', UnusualBehavior: 'Record the event without changing the operational state' })[s] || 'Record event' },
    cableLinks (cableId) { return this.links.filter(l => l.cable === cableId) },
    cableFlows (cableId) {
      const ids = new Set(this.cableLinks(cableId).map(l => l.id))
      return this.flows.filter(f => f.routes.some(r => r.hops.some(h => ids.has(h.link))))
    },
    fitGraph () { if (this.cy) this.cy.fit(undefined, 40) },
    animateFlow () {
      clearInterval(this.flowTimer)
      const edges=this.cy.edges('[flowPath="active"]')
      if (!edges.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      let offset=0
      this.flowTimer=setInterval(()=>{
        if (document.hidden) return
        offset=(offset+2)%24
        edges.style('line-dash-offset',-offset)
      },80)
    },
    topologyPaths (flow) {
      const pathLinks=new Map(), pathNodes=new Map()
      if (flow) {
        // Paint shared hops last in the color of the best usable route.
        for (const kind of ['inactive','alternative','active']) {
          for (const route of flow.routes) {
            const state=route.id===flow.activeRoute ? 'active' : route.available ? 'alternative' : 'inactive'
            if (state!==kind) continue
            for (const hop of route.hops) {
              const link=this.linkById.get(hop.link)
              if (!link) continue
              pathLinks.set(link.id,link.available ? kind : 'disconnected')
              pathNodes.set(link.source,kind)
              pathNodes.set(link.target,kind)
            }
          }
        }
        const endState=flow.activeRoute ? 'active' : 'inactive'
        pathNodes.set(flow.source,endState); pathNodes.set(flow.target,endState)
      }
      return {pathLinks, pathNodes}
    },
    renderGraph () {
      if (this.tab !== 'topology' || !this.state || !this.$refs.graph) return
      if (!window.cytoscape) { this.graphReady = false; return }
      const flow = this.flows.find(f => f.id === this.selectedFlowId)
      const {pathLinks,pathNodes}=this.topologyPaths(flow)
      const items = [...this.nodes]
      if (this.showSupport) items.push(...this.cables, ...this.state.vehicles)
      const media = this.showCommunication ? this.entities.filter(e=>['CommunicationTechnology','CommunicationChannel','CommunicationMedium'].includes(this.familyFor(e.type))) : []
      items.push(...media)
      const mediaIds = new Set(media.map(e=>e.id))
      const mediaRelations = this.state.relations.filter(r=>mediaIds.has(r.object) && ['usesCommunicationTechnology','usesNetworkTechnology','usesCommunicationChannelType','usesCommunicationMedium'].includes(r.relation))
      const owners = new Set(mediaRelations.filter(r=>['usesCommunicationTechnology','usesNetworkTechnology'].includes(r.relation)).map(r=>r.subject))
      items.push(...this.entities.filter(e=>owners.has(e.id)))
      const graphNodes = items.filter((e, i, arr) => arr.findIndex(x => x.id === e.id) === i)
      const elements = graphNodes.map(e => ({ data: {
        id: e.id, ...this.topologyEventLabel(e), flowPath:pathNodes.get(e.id) || '', type: e.type, family: this.familyFor(e.type) || '', status: e.status, highlighted: e.id === this.selectedId ? 'true' : 'false'
      } }))
      const shown = new Set(graphNodes.map(e => e.id))
      for (const r of mediaRelations) {
        if (shown.has(r.subject)) elements.push({data:{id:[r.subject,r.relation,r.object].join('|'),source:r.subject,target:r.object,label:r.relation,type:'media'}})
      }
      for (const r of this.state.relations || []) {
        if (r.relation === 'hasNetworkNode' && shown.has(r.subject) && shown.has(r.object)) {
          elements.push({ data: { id: 'hosting-' + r.subject + '-' + r.object, source: r.subject,
            target: r.object, label: r.relation, type: 'hosting', available: 'true', highlighted: 'false' } })
        }
      }
      ;(this.state.dependencies || []).forEach(dep => {
        if (this.showSupport && shown.has(dep.dependent) && shown.has(dep.required)) {
          elements.push({data: {id:dep.id+'-dep',source:dep.dependent,target:dep.required,
            label:[dep.label,dep.dependencyType].filter(Boolean).join(' · ') || 'Dependency',type:'dependency',mandatory:dep.mandatory ? 'true' : 'false',available:'true',highlighted:'false'}})
        }
      })
      this.links.forEach(l => {
        if (shown.has(l.source) && shown.has(l.target)) {
          const data = {
            ...this.topologyEventLabel(l), flowPath:pathLinks.get(l.id) || '', type: 'link', available: l.available ? 'true' : 'false',
            instance:l.id, highlighted: pathLinks.get(l.id)==='active' ? 'true' : 'false' }
          if (owners.has(l.id)) {
            // Cytoscape relations need a node endpoint for the link's own technology.
            elements.push({data:{...data,id:l.id+'|in',source:l.source,target:l.id,label:''}},
              {data:{...data,id:l.id+'|out',source:l.id,target:l.target,label:''}})
          } else elements.push({data:{...data,id:l.id,source:l.source,target:l.target}})
        }
        if (l.cable && shown.has(l.cable)) {
          for (const endpoint of [l.source, l.target]) {
            if (shown.has(endpoint)) {
              const id = 'physical-' + l.id + '-' + endpoint
              elements.push({ data: { id, source: l.cable, target: endpoint,
                label: 'Cable for ' + l.label, type: 'physical', available: 'true', highlighted: 'false' } })
            }
          }
        }
      })
      // Cytoscape fans parallel edges into curves. Give their labels room on both sides.
      const bundles = new Map()
      for (const {data} of elements) {
        if (!data.source) continue
        const pair = JSON.stringify([data.source, data.target].sort())
        if (!bundles.has(pair)) bundles.set(pair, [])
        bundles.get(pair).push(data)
      }
      for (const bundle of bundles.values()) {
        for (const edge of bundle) edge.bundled = bundle.length > 1 ? 'yes' : 'no'
      }
      const network=this.networks.find(n=>n.id===this.topologyNetwork)
      const member=id=>id===network?.id || this.memberships.get(id)?.includes(network?.id)
      for (const {data} of elements) {
        const id=data.instance || data.id
        const inside=data.source && data.type!=='link' ? member(data.source) && member(data.target) : member(id)
        data.outsideNetwork=network && !inside ? 'yes' : 'no'
      }
      // Keep pan, zoom and dragged positions when polling or changing the selection.
      if (this.cy && this.cy.container() === this.$refs.graph &&
          this.cy.elements().length === elements.length && elements.every(el => this.cy.hasElementWithId(el.data.id))) {
        this.cy.batch(() => {
          for (const {data} of elements) {
            const item = this.cy.getElementById(data.id)
            if (item.isEdge() && (item.data('source') !== data.source || item.data('target') !== data.target)) {
              item.move({source:data.source, target:data.target})
            }
            item.data(data)
          }
        })
        this.animateFlow()
        return
      }
      clearInterval(this.flowTimer)
      if (this.cy) this.cy.destroy()
      this.cy = window.cytoscape({
        container: this.$refs.graph,
        elements,
        layout: { name: 'cose', animate: false, padding: 24, idealEdgeLength: 130, nodeRepulsion: 1000000 },
        style: [
          { selector: 'node', style: { 'shape': 'round-rectangle', 'background-color': '#e8f2f4', 'border-color': '#1f6f8b', 'border-width': 1.6, 'label': 'data(label)', 'text-wrap': 'wrap', 'text-max-width': '105px', 'font-size': 10.5, 'color': '#0f2f4a', 'text-valign': 'center', 'text-halign': 'center', 'width': 114, 'height': 44, 'padding': '5px' } },
          { selector: 'node[type = "CableSegment"]', style: { 'shape': 'hexagon', 'background-color': '#fff1d6', 'border-color': '#de9e35', 'height': 70, 'width': 120 } },
          { selector: 'node[family = "Platform"]', style: { 'shape': 'ellipse', 'background-color': '#e8f2f4', 'border-color': '#1f6f8b', 'width': 108, 'height': 60 } },
          { selector: 'node[status = "Failed"]', style: { 'background-color': '#fee2e2', 'border-color': '#dc5353', 'border-width': 3 } },
          { selector: 'node[highlighted = "true"]', style: { 'border-width': 4, 'border-color': '#1f6f8b' } },
          { selector: 'edge', style: { 'curve-style': 'bezier', 'label': 'data(label)', 'font-size': 9, 'color': '#0f2f4a', 'text-wrap': 'wrap', 'text-max-width': 130, 'text-background-color': '#fff', 'text-background-opacity': 0.92, 'text-background-padding': 2 } },
          { selector: 'edge[type = "link"]', style: { 'width': 2.6, 'line-color': '#0f2f4a', 'target-arrow-color': '#0f2f4a', 'target-arrow-shape': 'triangle' } },
          { selector: 'edge[type = "link"][available = "false"]', style: { 'line-color': '#dc5353', 'target-arrow-color': '#dc5353', 'line-style': 'dashed' } },
          { selector:'edge[flowPath="active"],edge[flowPath="alternative"],edge[flowPath="inactive"],edge[flowPath="disconnected"]', style:{'width':6,'arrow-scale':1.5,'line-style':'dashed','line-dash-pattern':[16,8],'z-index':5} },
          { selector:'edge[flowPath="active"]', style:{'line-color':'#00785e','target-arrow-color':'#00785e'} },
          { selector:'edge[flowPath="alternative"]', style:{'line-color':'#c38a00','target-arrow-color':'#c38a00'} },
          { selector:'edge[flowPath="disconnected"]', style:{'line-color':'#b42c38','target-arrow-color':'#b42c38'} },
          { selector:'edge[flowPath="inactive"]', style:{'line-color':'#627381','target-arrow-color':'#627381'} },
          { selector:'node[flowPath="alternative"]', style:{'border-color':'#c38a00','border-width':4} },
          { selector:'node[flowPath="active"]', style:{'border-color':'#00785e','border-width':4} },
          { selector:'node[flowPath="inactive"][status!="Failed"]', style:{'border-color':'#627381','border-width':3} },
          { selector: 'edge[type = "physical"]', style: { 'line-style': 'dotted', 'line-color': '#d8a757', 'width': 1, 'line-opacity': 0.75 } },
          { selector: 'edge[type = "hosting"],edge[type = "dependency"]', style: { 'curve-style': 'bezier', 'line-style': 'dashed', 'line-color': '#1f6f8b', 'width': 1.5, 'target-arrow-shape':'triangle', 'target-arrow-color':'#1f6f8b', 'line-opacity': 0.7 } },
          { selector:'edge[type="dependency"]', style:{'line-color':'#69508c','target-arrow-color':'#69508c'} },
          { selector:'edge[type="dependency"][mandatory="false"]', style:{'line-style':'dotted'} },
          { selector:'edge[bundled="yes"]', style:{'control-point-step-size':120, 'text-rotation':'autorotate'} },
          { selector:'edge[type="media"]', style:{'line-style':'dotted','line-color':'#356e79','target-arrow-shape':'triangle','target-arrow-color':'#356e79','width':2} },
          { selector:'node[family="CommunicationTechnology"],node[family="CommunicationChannel"],node[family="CommunicationMedium"]', style:{'shape':'round-tag','background-color':'#d9ebe8','border-color':'#356e79'} },
          { selector:'edge[type="link"]', style:{'text-events':'yes'} },
          { selector:'[eventKind="failure"],[eventKind="security"],[eventKind="observation"]', style:{'text-background-opacity':1,'text-background-padding':3,'font-weight':'bold','z-index':8} },
          { selector:'[eventKind="failure"]', style:{'color':'#fff','text-background-color':'#902939'} },
          { selector:'[eventKind="security"]', style:{'color':'#fff','text-background-color':'#634388'} },
          { selector:'[eventKind="observation"]', style:{'color':'#fff','text-background-color':'#855600'} },
          { selector:'edge[eventKind="failure"]', style:{'mid-target-arrow-shape':'tee','mid-target-arrow-color':'#902939'} },
          { selector:'[outsideNetwork="yes"]', style:{opacity:0.25} },
          { selector: ':selected', style: { 'overlay-opacity': 0.15, 'overlay-color': '#1f6f8b' } }
        ]
      })
      this.cy.on('tap', 'node, edge[type = "link"]', e => { this.selectedId = e.target.data('instance') || e.target.id(); this.renderGraph() })
      this.animateFlow()
      this.graphReady = true
    }
  },
  async mounted () {
    const cssUrl='/assets/vendor/bootstrap/bootstrap.min.css'
    let sheet=document.querySelector('link[href="'+cssUrl+'"]')
    const cssReady=sheet?.sheet ? Promise.resolve() : new Promise((resolve,reject)=>{
      if (!sheet) { sheet=document.createElement('link'); sheet.rel='stylesheet'; sheet.href=cssUrl }
      sheet.addEventListener('load',resolve,{once:true});sheet.addEventListener('error',reject,{once:true})
      if (!sheet.isConnected) document.head.append(sheet)
    })
    const jsReady=window.bootstrap?.Modal ? Promise.resolve() : new Promise((resolve,reject)=>{
      const script=document.createElement('script')
      script.src='/assets/vendor/bootstrap/bootstrap.bundle.min.js'
      script.onload=resolve; script.onerror=reject
      document.head.append(script)
    })
    this.bootstrapReady=Promise.all([cssReady,jsReady])
    this.bootstrapReady.catch(()=>{ this.error='Local Bootstrap assets could not be loaded.' })
    document.addEventListener('fullscreenchange',this.syncFullscreen)
    await this.refresh()
    const waitForLibrary = (tries) => {
      if (this.tab !== 'topology') return
      if (window.cytoscape) { this.renderGraph(); return }
      if (tries < 40) setTimeout(() => waitForLibrary(tries + 1), 250)
    }
    waitForLibrary(0)
    this.polling = setInterval(() => { if (!this.busy) this.refresh() }, 10000)
  },
  beforeUnmount () { if (this.confirmMessage) window.bootstrap?.Modal.getInstance(this.$refs.confirmDialog)?.hide() },
  unmounted () { clearInterval(this.flowTimer); document.removeEventListener('fullscreenchange',this.syncFullscreen); if (this.polling) clearInterval(this.polling); if (this.cy) this.cy.destroy() }
}
