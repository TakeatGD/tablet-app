package com.takeat;
import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.uimanager.ViewManager;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class MyAppPackage implements ReactPackage {

   @Override
   public List<ViewManager> createViewManagers(ReactApplicationContext reactContext) {
       return Collections.emptyList();
   }

   @Override
   public List<NativeModule> createNativeModules(
           ReactApplicationContext reactContext) {
       List<NativeModule> modules = new ArrayList<>();

       modules.add(new LoggingModule(reactContext));
       modules.add(new WatchdogModule(reactContext));
       modules.add(new MemoryPressureModule(reactContext));
       modules.add(new TotemConfigModule(reactContext));
       modules.add(new KioskModule(reactContext));
       modules.add(new AppUpdateModule(reactContext));

       return modules;
   }

}