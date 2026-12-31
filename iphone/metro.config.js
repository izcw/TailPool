const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')
const config = getDefaultConfig(__dirname)
// Shared media code has no dependency on the DOM or the web app.
config.watchFolders.push(path.resolve(__dirname, '../web/src/media'))
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')]
module.exports = config
