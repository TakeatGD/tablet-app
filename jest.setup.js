// Mock Animated API to avoid bezier issues in tests
// This must be done before any imports that use Easing

const mockEasingFn = (fn) => {
    if (typeof fn === 'function') {
        return fn;
    }
    return (t) => t;
};

const easingMock = {
    linear: (t) => t,
    ease: (t) => t,
    quad: (t) => t * t,
    cubic: (t) => t * t * t,
    poly: () => (t) => t,
    sin: (t) => 1 - Math.cos((t * Math.PI) / 2),
    circle: (t) => 1 - Math.sqrt(1 - t * t),
    exp: (t) => Math.pow(2, 10 * (t - 1)),
    elastic: (t) => t,
    back: (t) => t,
    bounce: (t) => t,
    bezier: () => (t) => t,
    in: mockEasingFn,
    out: mockEasingFn,
    inOut: mockEasingFn,
};

jest.mock('react-native/Libraries/Animated/Easing', () => easingMock);
