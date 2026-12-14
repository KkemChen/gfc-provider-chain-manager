const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

function loadPluginHarness() {
  const files = new Map([['data/subscribes.yaml', '[]']])
  const Plugins = {
    useSubscribesStore: () => ({ subscribes: [], getSubscribeById: () => ({ proxies: [] }) }),
    deepClone(value) {
      return JSON.parse(JSON.stringify(value))
    },
    ReadFile(file) {
      return Promise.resolve(files.get(file) || '')
    },
    WriteFile(file, content) {
      files.set(file, content)
      return Promise.resolve()
    },
    RemoveFile(file) {
      files.delete(file)
      return Promise.resolve()
    },
    YAML: {
      parse(content) {
        return JSON.parse(content)
      },
      stringify(value) {
        return JSON.stringify(value)
      },
    },
  }

  const sourcePath = path.join(__dirname, '..', 'src', 'plugin-provider-chain-manager.js')
  const source = fs.readFileSync(sourcePath, 'utf8')
  const context = vm.createContext({ Plugins, setTimeout })
  vm.runInContext(
    `${source}\n;globalThis.__testHooks = { createVirtualSubscription, onGenerate };`,
    context,
    { filename: sourcePath },
  )

  return { files, ...context.__testHooks }
}

function makeFixture() {
  const targetName = 'Webshare US Sacramento'
  const viaName = '美国1←A1·0.3倍·AnyTLS#18057'
  const config = {
    proxies: [
      {
        name: viaName,
        type: 'anytls',
        server: 'front.example',
        port: 443,
        password: 'front-secret',
      },
    ],
    'proxy-providers': {
      source_provider: { type: 'file', path: '../subscribes/source.yaml' },
      ID_provider_chain_virtual: { type: 'file', path: '../subscribes/ID_provider_chain_virtual.yaml' },
    },
    'proxy-groups': [
      {
        name: 'claude',
        type: 'select',
        use: ['source_provider', 'ID_provider_chain_virtual'],
        proxies: [],
      },
    ],
  }
  const context = {
    idToName: { target_id: targetName, via_id: viaName },
    providerProxies: [
      {
        name: targetName,
        type: 'socks5',
        server: 'outlet.example',
        port: 1080,
        username: 'user',
        password: 'outlet-secret',
      },
    ],
    providerIdByNodeName: { [targetName]: 'source_provider' },
    chainNameByTargetId: {},
    chainNameByTargetName: {},
  }
  const rules = [
    {
      targetId: 'target_id',
      viaId: 'via_id',
      targetName,
      viaName,
      enabled: true,
    },
  ]

  return { config, context, rules }
}

test('inlines generated chain proxies and attaches their names to related groups', async () => {
  const harness = loadPluginHarness()
  const { config, context, rules } = makeFixture()
  const subscribesStore = { subscribes: [] }

  await harness.createVirtualSubscription(
    config,
    context,
    rules,
    { attachVirtualProvider: true },
    subscribesStore,
  )

  const generated = config.proxies.find((proxy) => proxy['dialer-proxy'])
  assert.ok(generated)
  assert.equal(generated.type, 'socks5')
  assert.equal(generated['dialer-proxy'], '美国1←A1·0.3倍·AnyTLS#18057')
  assert.equal(config['proxy-providers'].ID_provider_chain_virtual, undefined)
  assert.deepEqual(Array.from(config['proxy-groups'][0].use), ['source_provider'])
  assert.deepEqual(Array.from(config['proxy-groups'][0].proxies), [generated.name])
  assert.equal(subscribesStore.subscribes[0].id, 'ID_provider_chain_virtual')

  const persisted = JSON.parse(harness.files.get('data/subscribes/ID_provider_chain_virtual.yaml'))
  assert.equal(persisted.proxies[0].name, generated.name)
})

test('regeneration replaces prior generated proxies instead of duplicating them', async () => {
  const harness = loadPluginHarness()
  const { config, context, rules } = makeFixture()
  const subscribesStore = { subscribes: [] }

  await harness.createVirtualSubscription(config, context, rules, { attachVirtualProvider: true }, subscribesStore)
  await harness.createVirtualSubscription(config, context, rules, { attachVirtualProvider: true }, subscribesStore)

  assert.equal(config.proxies.filter((proxy) => proxy['dialer-proxy']).length, 1)
  assert.equal(config['proxy-groups'][0].proxies.length, 1)
})

test('keeps generated proxies top-level when automatic group attachment is disabled', async () => {
  const harness = loadPluginHarness()
  const { config, context, rules } = makeFixture()

  await harness.createVirtualSubscription(
    config,
    context,
    rules,
    { attachVirtualProvider: false },
    { subscribes: [] },
  )

  assert.equal(config.proxies.filter((proxy) => proxy['dialer-proxy']).length, 1)
  assert.deepEqual(Array.from(config['proxy-groups'][0].use), ['source_provider'])
  assert.deepEqual(Array.from(config['proxy-groups'][0].proxies), [])
})

test('skips a removed front node even when its name remains in saved metadata', async () => {
  const harness = loadPluginHarness()
  const { config, context, rules } = makeFixture()
  config.proxies = []
  await harness.createVirtualSubscription(config, context, rules, { attachVirtualProvider: true }, { subscribes: [] })
  assert.equal(config.proxies.length, 0)
  assert.equal(harness.files.has('data/subscribes/ID_provider_chain_virtual.yaml'), false)
})

for (const outputPaused of [false, true]) {
  test(`handles stale group members after refresh (paused=${outputPaused})`, async () => {
    const { files, onGenerate } = loadPluginHarness()
    files.set('data/third/provider-chain-manager/demo.json', JSON.stringify({ options: { outputPaused }, rules: [] }))
    const groups = [
      { name: 'mixed', proxies: ['removed', 'kept', 'DIRECT', 'empty'] },
      { name: 'empty', proxies: ['removed'] },
      { name: 'provider', proxies: ['removed'], use: ['source'] },
      { name: 'auto', proxies: ['removed'], 'include-all': true },
    ]
    const profile = {
      id: 'demo',
      proxyGroupsConfig: groups.map(g => ({
        name: g.name,
        proxies: g.proxies.map(name => ({ name, type: name === 'DIRECT' ? 'Built-In' : 'source' })),
      })),
    }
    await onGenerate({ proxies: [{ name: 'kept' }], 'proxy-groups': groups }, profile)
    assert.deepEqual(groups.map(g => Array.from(g.proxies)), [['kept', 'DIRECT', 'empty'], ['REJECT'], [], []])
    assert.equal(profile.proxyGroupsConfig[0].proxies.length, 4)
  })
}
