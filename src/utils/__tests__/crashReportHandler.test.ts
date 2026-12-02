import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import {
    saveCrashReport,
    sendPendingCrashReport,
    CrashReport,
} from '../crashReportHandler';

jest.mock('react-native', () => {
    const actualRN = jest.requireActual('react-native');
    actualRN.NativeModules.LoggingModule = {
        sendLog: jest.fn(),
        sendLogAck: jest.fn(),
        setAuthToken: jest.fn(),
    };
    return actualRN;
});

/**
 * Unit tests for error handling in saveCrashReport.
 *
 * **Validates: Requirements 2.3**
 * IF saving to Local_Storage fails, THEN THE Crash_Report_Handler SHALL
 * log the failure to the console without throwing an additional exception.
 */

const validReport: CrashReport = {
    errorMessage: 'Test error',
    stackTrace: 'Error: Test error\n    at Object.<anonymous>',
    timestamp: '2024-01-01T00:00:00.000Z',
    isFatal: false,
};

describe('saveCrashReport error handling', () => {
    let consoleErrorSpy: jest.SpyInstance;

    beforeEach(async () => {
        await AsyncStorage.clear();
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
    });

    it('should not throw when AsyncStorage.setItem fails', async () => {
        const storageError = new Error('AsyncStorage write failure');
        (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(storageError);

        // saveCrashReport should resolve without throwing
        await expect(saveCrashReport(validReport)).resolves.toBeUndefined();
    });

    it('should call console.error when AsyncStorage.setItem fails', async () => {
        const storageError = new Error('AsyncStorage write failure');
        (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(storageError);

        await saveCrashReport(validReport);

        expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
        expect(consoleErrorSpy).toHaveBeenCalledWith(
            'Failed to save crash report:',
            storageError
        );
    });
});

/**
 * Unit tests for sendPendingCrashReport edge cases.
 *
 * **Validates: Requirements 3.3**
 * WHEN no saved Crash_Report exists in Local_Storage, THE Crash_Report_Handler
 * SHALL skip the send step without producing an error.
 * Also covers corrupted JSON handling and LoggingModule unavailability.
 */

const CRASH_REPORT_KEY = '@Takeat:crashReport';

describe('sendPendingCrashReport edge cases', () => {
    const mockSendLogAck = NativeModules.LoggingModule.sendLogAck as jest.Mock;
    let consoleErrorSpy: jest.SpyInstance;

    beforeEach(async () => {
        await AsyncStorage.clear();
        mockSendLogAck.mockReset();
        mockSendLogAck.mockResolvedValue(true);
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
    });

    it('should do nothing when storage is empty (sendLogAck not called)', async () => {
        await sendPendingCrashReport();

        expect(mockSendLogAck).not.toHaveBeenCalled();
    });

    it('should handle corrupted JSON gracefully (delete entry, no throw)', async () => {
        await AsyncStorage.setItem(CRASH_REPORT_KEY, '{not valid json!!!');

        await expect(sendPendingCrashReport()).resolves.toBeUndefined();

        // Corrupted entry should be deleted
        const stored = await AsyncStorage.getItem(CRASH_REPORT_KEY);
        expect(stored).toBeNull();

        // sendLogAck should not have been called
        expect(mockSendLogAck).not.toHaveBeenCalled();
    });

    it('should retain the report when delivery is not acked', async () => {
        const report: CrashReport = {
            errorMessage: 'Test error',
            stackTrace: 'Error: Test\n    at test',
            timestamp: '2024-06-01T12:00:00.000Z',
            isFatal: true,
        };
        await AsyncStorage.setItem(CRASH_REPORT_KEY, JSON.stringify(report));
        // Backend não confirmou (sem token / não-2xx): resolve false.
        mockSendLogAck.mockResolvedValue(false);

        await sendPendingCrashReport();

        const stored = await AsyncStorage.getItem(CRASH_REPORT_KEY);
        expect(stored).not.toBeNull();
        expect(JSON.parse(stored!)).toEqual(report);
    });

    it('should handle LoggingModule unavailability (no throw, report retained)', async () => {
        const report: CrashReport = {
            errorMessage: 'Test error',
            stackTrace: 'Error: Test\n    at test',
            timestamp: '2024-06-01T12:00:00.000Z',
            isFatal: true,
        };
        await AsyncStorage.setItem(CRASH_REPORT_KEY, JSON.stringify(report));

        // Temporarily remove LoggingModule
        const originalModule = NativeModules.LoggingModule;
        NativeModules.LoggingModule = undefined as any;

        // Re-import to pick up the changed NativeModules value.
        // The module caches LoggingModule at import time via destructuring,
        // so we need to reset the module registry.
        jest.resetModules();

        const {
            sendPendingCrashReport: freshSend,
        } = require('../crashReportHandler');

        await expect(freshSend()).resolves.toBeUndefined();

        // sendLogAck should not have been called
        expect(originalModule.sendLogAck).not.toHaveBeenCalled();

        // Report should be retained in storage
        const stored = await AsyncStorage.getItem(CRASH_REPORT_KEY);
        expect(stored).not.toBeNull();
        expect(JSON.parse(stored!)).toEqual(report);

        // Restore LoggingModule
        NativeModules.LoggingModule = originalModule;
    });
});

/**
 * Unit tests for initCrashReportHandler integration points.
 *
 * **Validates: Requirements 1.1, 1.2**
 * 1.1 - WHEN an unhandled JavaScript exception occurs, THE Crash_Report_Handler
 *       SHALL intercept the exception using ErrorUtils.setGlobalHandler.
 * 1.2 - WHEN an unhandled JavaScript promise rejection occurs, THE Crash_Report_Handler
 *       SHALL intercept the rejection.
 */
describe('initCrashReportHandler integration points', () => {
    // globalThis do RN não tipa addEventListener — cast contido no
    // boundary, espelhando o do próprio crashReportHandler.
    const g = globalThis as {
        addEventListener?: (
            type: string,
            listener: (event: unknown) => void
        ) => void;
    };

    let originalSetGlobalHandler: typeof ErrorUtils.setGlobalHandler;
    let originalAddEventListener: typeof g.addEventListener;

    beforeEach(() => {
        // Save originals
        originalSetGlobalHandler = ErrorUtils.setGlobalHandler;
        originalAddEventListener = g.addEventListener;

        // Mock ErrorUtils.setGlobalHandler
        (ErrorUtils as any).setGlobalHandler = jest.fn();

        // Mock globalThis.addEventListener
        g.addEventListener = jest.fn();

        // Reset module registry so initCrashReportHandler runs fresh
        jest.resetModules();
    });

    afterEach(() => {
        // Restore originals
        (ErrorUtils as any).setGlobalHandler = originalSetGlobalHandler;
        g.addEventListener = originalAddEventListener;
    });

    it('should register a global error handler via ErrorUtils.setGlobalHandler', () => {
        const { initCrashReportHandler } = require('../crashReportHandler');
        initCrashReportHandler();

        expect(ErrorUtils.setGlobalHandler).toHaveBeenCalledTimes(1);
        expect(ErrorUtils.setGlobalHandler).toHaveBeenCalledWith(
            expect.any(Function)
        );
    });

    it('should register an unhandledrejection listener on globalThis', () => {
        const { initCrashReportHandler } = require('../crashReportHandler');
        initCrashReportHandler();

        expect(g.addEventListener).toHaveBeenCalledWith(
            'unhandledrejection',
            expect.any(Function)
        );
    });
});
