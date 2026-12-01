import fc from 'fast-check';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import {
    buildCrashReport,
    saveCrashReport,
    sendPendingCrashReport,
    CrashReport,
} from '../crashReportHandler';

// Mock NativeModules.LoggingModule so the module-level destructuring picks it up.
// jest.mock is hoisted above imports, so we define os métodos directly on the mock object
// and retrieve the reference via NativeModules in the tests.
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
 * Property 1: CrashReport construction preserves error data
 *
 * For any Error object with an arbitrary message and stack trace,
 * calling buildCrashReport(error, isFatal) should produce a CrashReport whose
 * errorMessage equals the error's message, whose stackTrace contains the
 * error's stack (or a fallback string), whose timestamp is a valid ISO 8601
 * UTC string, and whose isFatal matches the input flag.
 *
 * **Validates: Requirements 1.3**
 */

const ISO_8601_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('Property 1: CrashReport construction preserves error data', () => {
    it('should preserve error message, stack trace, timestamp, and isFatal flag', () => {
        fc.assert(
            fc.property(
                fc.string(),
                fc.option(fc.string(), { nil: undefined }),
                fc.boolean(),
                (message, stack, isFatal) => {
                    const error = new Error(message);
                    if (stack !== undefined) {
                        error.stack = stack;
                    } else {
                        // Force stack to be undefined to test fallback
                        error.stack = undefined;
                    }

                    const report = buildCrashReport(error, isFatal);

                    // errorMessage equals the error's message
                    expect(report.errorMessage).toBe(message);

                    // stackTrace contains the error's stack or fallback.
                    // The implementation uses `error.stack || 'No stack trace available'`,
                    // so falsy stacks (undefined, empty string) produce the fallback.
                    if (stack) {
                        expect(report.stackTrace).toBe(stack);
                    } else {
                        expect(report.stackTrace).toBe(
                            'No stack trace available'
                        );
                    }

                    // timestamp is a valid ISO 8601 UTC string
                    expect(report.timestamp).toMatch(ISO_8601_REGEX);
                    expect(new Date(report.timestamp).toISOString()).toBe(
                        report.timestamp
                    );

                    // isFatal matches input
                    expect(report.isFatal).toBe(isFatal);
                }
            ),
            { numRuns: 100 }
        );
    });
});

/**
 * Property 2: CrashReport serialization round-trip
 *
 * For any valid CrashReport object, saving it to AsyncStorage via
 * saveCrashReport and then reading it back via AsyncStorage.getItem
 * and parsing the JSON should produce an object equal to the original.
 *
 * **Validates: Requirements 2.1, 2.2**
 */

const CRASH_REPORT_KEY = '@Takeat:crashReport';

/** Arbitrary that generates valid CrashReport objects */
const crashReportArb: fc.Arbitrary<CrashReport> = fc.record({
    errorMessage: fc.string(),
    stackTrace: fc.string(),
    timestamp: fc
        .integer({ min: 946684800000, max: 4102444799999 })
        .map((ms) => new Date(ms).toISOString()),
    isFatal: fc.boolean(),
});

describe('Property 2: CrashReport serialization round-trip', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    it('should produce an equal object after save and read-back', async () => {
        await fc.assert(
            fc.asyncProperty(crashReportArb, async (report) => {
                await saveCrashReport(report);

                const stored = await AsyncStorage.getItem(CRASH_REPORT_KEY);
                expect(stored).not.toBeNull();

                const parsed = JSON.parse(stored!);
                expect(parsed).toEqual(report);
            }),
            { numRuns: 100 }
        );
    });
});

/**
 * Property 6: At most one report in storage
 *
 * For any sequence of two or more CrashReports saved via saveCrashReport,
 * AsyncStorage.getItem('@Takeat:crashReport') should return only the last
 * saved report, and there should be no other crash report keys in storage.
 *
 * **Validates: Requirements 6.1**
 */

describe('Property 6: At most one report in storage', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    it('should store only the last saved report when multiple reports are saved sequentially', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.array(crashReportArb, { minLength: 2, maxLength: 10 }),
                async (reports) => {
                    // Save each report sequentially
                    for (const report of reports) {
                        await saveCrashReport(report);
                    }

                    const lastReport = reports[reports.length - 1];

                    // Assert only the last saved report is in storage
                    const stored = await AsyncStorage.getItem(CRASH_REPORT_KEY);
                    expect(stored).not.toBeNull();
                    const parsed = JSON.parse(stored!);
                    expect(parsed).toEqual(lastReport);

                    // Assert no other crash report keys exist in storage
                    const allKeys = await AsyncStorage.getAllKeys();
                    const crashKeys = allKeys.filter((key: string) =>
                        key.includes('crashReport')
                    );
                    expect(crashKeys).toHaveLength(1);
                    expect(crashKeys[0]).toBe(CRASH_REPORT_KEY);
                }
            ),
            { numRuns: 100 }
        );
    });
});

/**
 * Property 3: Send uses correct logType and report data
 *
 * For any CrashReport stored in AsyncStorage, calling sendPendingCrashReport()
 * should invoke LoggingModule.sendLogAck with logType equal to "crash_report",
 * a bundleData JSON string containing the report's stackTrace, timestamp, and
 * isFatal fields, and errorMessage equal to the report's errorMessage.
 *
 * **Validates: Requirements 3.2**
 */

describe('Property 3: Send uses correct logType and report data', () => {
    const mockSendLogAck = NativeModules.LoggingModule.sendLogAck as jest.Mock;

    beforeEach(async () => {
        await AsyncStorage.clear();
        mockSendLogAck.mockReset();
        mockSendLogAck.mockResolvedValue(true);
    });

    it('should call sendLogAck with correct logType, bundleData, and errorMessage', async () => {
        await fc.assert(
            fc.asyncProperty(crashReportArb, async (report) => {
                // Store the report in AsyncStorage
                await AsyncStorage.setItem(
                    CRASH_REPORT_KEY,
                    JSON.stringify(report)
                );

                mockSendLogAck.mockClear();

                await sendPendingCrashReport();

                // sendLogAck should have been called exactly once
                expect(mockSendLogAck).toHaveBeenCalledTimes(1);

                const [logType, bundleData, errorMessage] =
                    mockSendLogAck.mock.calls[0];

                // logType must be "crash_report"
                expect(logType).toBe('crash_report');

                // bundleData must be a JSON string containing stackTrace, timestamp, isFatal
                const parsed = JSON.parse(bundleData);
                expect(parsed.stackTrace).toBe(report.stackTrace);
                expect(parsed.timestamp).toBe(report.timestamp);
                expect(parsed.isFatal).toBe(report.isFatal);

                // errorMessage must match the report's errorMessage
                expect(errorMessage).toBe(report.errorMessage);
            }),
            { numRuns: 100 }
        );
    });
});

/**
 * Property 4: Successful send clears storage
 *
 * For any CrashReport stored in AsyncStorage, after sendPendingCrashReport()
 * completes without error, AsyncStorage.getItem('@Takeat:crashReport') should
 * return null.
 *
 * **Validates: Requirements 4.1, 4.2, 6.2**
 */

describe('Property 4: Successful send clears storage', () => {
    const mockSendLogAck = NativeModules.LoggingModule.sendLogAck as jest.Mock;

    beforeEach(async () => {
        await AsyncStorage.clear();
        mockSendLogAck.mockReset();
        mockSendLogAck.mockResolvedValue(true);
    });

    it('should clear storage after a successful send', async () => {
        await fc.assert(
            fc.asyncProperty(crashReportArb, async (report) => {
                // Store the report in AsyncStorage
                await AsyncStorage.setItem(
                    CRASH_REPORT_KEY,
                    JSON.stringify(report)
                );

                // sendLogAck resolve true (2xx confirmado)
                mockSendLogAck.mockClear();

                await sendPendingCrashReport();

                // After successful send, storage should be cleared
                const stored = await AsyncStorage.getItem(CRASH_REPORT_KEY);
                expect(stored).toBeNull();
            }),
            { numRuns: 100 }
        );
    });
});

/**
 * Property 5: Failed send retains report for retry
 *
 * For any CrashReport stored in AsyncStorage, if LoggingModule.sendLogAck throws
 * an error during sendPendingCrashReport(), the CrashReport should still be
 * present in AsyncStorage (i.e., AsyncStorage.getItem('@Takeat:crashReport')
 * returns the original report JSON).
 *
 * **Validates: Requirements 4.3**
 */

describe('Property 5: Failed send retains report for retry', () => {
    const mockSendLogAck = NativeModules.LoggingModule.sendLogAck as jest.Mock;
    let consoleErrorSpy: jest.SpyInstance;

    beforeEach(async () => {
        await AsyncStorage.clear();
        mockSendLogAck.mockReset();
        // Suppress console.error since errors are expected in this test
        consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation(() => {});
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
    });

    it('should retain the report in storage when sendLogAck throws', async () => {
        await fc.assert(
            fc.asyncProperty(crashReportArb, async (report) => {
                const reportJson = JSON.stringify(report);

                // Store the report in AsyncStorage
                await AsyncStorage.setItem(CRASH_REPORT_KEY, reportJson);

                // Mock sendLogAck to throw an error
                mockSendLogAck.mockClear();
                mockSendLogAck.mockRejectedValue(new Error('Network failure'));

                await sendPendingCrashReport();

                // After failed send, the report should still be in storage
                const stored = await AsyncStorage.getItem(CRASH_REPORT_KEY);
                expect(stored).not.toBeNull();
                expect(JSON.parse(stored!)).toEqual(report);
            }),
            { numRuns: 100 }
        );
    });
});
