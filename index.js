import { AppRegistry } from 'react-native';
import App from './src/App';
import { name as appName } from './app.json';
import { initCrashReportHandler } from './src/utils/crashReportHandler';

initCrashReportHandler();

AppRegistry.registerComponent(appName, () => App);
