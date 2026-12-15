#import <Foundation/Foundation.h>
#import <CoreLocation/CoreLocation.h>

typedef struct {
    int ok;
    int denied;
    double latitude;
    double longitude;
    double accuracy;
} AiraPayMacLocationResult;

@interface AiraPayLocationFetcher : NSObject <CLLocationManagerDelegate>
@property (nonatomic, strong) CLLocationManager *manager;
@property (nonatomic, strong) CLLocation *bestLocation;
@property (nonatomic, assign) AiraPayMacLocationResult result;
@property (nonatomic, assign) BOOL finished;
@property (nonatomic, assign) BOOL refinementScheduled;
@property (nonatomic, strong) dispatch_semaphore_t semaphore;
@end

@implementation AiraPayLocationFetcher

- (instancetype)initWithSemaphore:(dispatch_semaphore_t)sem {
    self = [super init];
    if (self) {
        _semaphore = sem;
        _finished = NO;
        _refinementScheduled = NO;
        _bestLocation = nil;
        _result.ok = 0;
        _result.denied = 0;
        _result.latitude = 0.0;
        _result.longitude = 0.0;
        _result.accuracy = -1.0;
    }
    return self;
}

- (void)finishWithOk:(int)ok denied:(int)denied lat:(double)lat lng:(double)lng acc:(double)acc {
    if (self.finished) return;
    self.finished = YES;
    self.result = (AiraPayMacLocationResult){ ok, denied, lat, lng, acc };
    [self.manager stopUpdatingLocation];
    self.manager.delegate = nil;
    dispatch_semaphore_signal(self.semaphore);
}

- (void)finishWithBestIfNeeded {
    if (self.finished || !self.bestLocation) return;
    [self finishWithOk:1
                denied:0
                   lat:self.bestLocation.coordinate.latitude
                   lng:self.bestLocation.coordinate.longitude
                   acc:self.bestLocation.horizontalAccuracy];
}

- (void)start {
    if (![CLLocationManager locationServicesEnabled]) {
        [self finishWithOk:0 denied:1 lat:0 lng:0 acc:-1];
        return;
    }

    self.manager = [[CLLocationManager alloc] init];
    self.manager.delegate = self;
    self.manager.desiredAccuracy = kCLLocationAccuracyBest;
    self.manager.distanceFilter = kCLDistanceFilterNone;

    CLAuthorizationStatus status = self.manager.authorizationStatus;
    if (status == kCLAuthorizationStatusDenied || status == kCLAuthorizationStatusRestricted) {
        [self finishWithOk:0 denied:1 lat:0 lng:0 acc:-1];
        return;
    }

    if (status == kCLAuthorizationStatusNotDetermined) {
        [self.manager requestWhenInUseAuthorization];
    }

    [self.manager startUpdatingLocation];
}

- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    CLAuthorizationStatus status = manager.authorizationStatus;
    if (status == kCLAuthorizationStatusDenied || status == kCLAuthorizationStatusRestricted) {
        [self finishWithOk:0 denied:1 lat:0 lng:0 acc:-1];
    } else if (status == kCLAuthorizationStatusAuthorizedAlways
#if defined(__MAC_OS_X_VERSION_MAX_ALLOWED) && __MAC_OS_X_VERSION_MAX_ALLOWED >= 101500
               || status == kCLAuthorizationStatusAuthorizedWhenInUse
#endif
    ) {
        [manager startUpdatingLocation];
    }
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    (void)manager;
    if (self.finished) return;

    for (CLLocation *loc in locations) {
        if (!loc || loc.horizontalAccuracy < 0) continue;

        // Ignore stale cached coordinates older than 15 seconds
        if (fabs([loc.timestamp timeIntervalSinceNow]) > 15.0) continue;

        if (!self.bestLocation || loc.horizontalAccuracy < self.bestLocation.horizontalAccuracy) {
            self.bestLocation = loc;
        }
    }

    if (!self.bestLocation) return;

    // Immediately lock once macOS Wi-Fi Positioning achieves <= 30m precision
    if (self.bestLocation.horizontalAccuracy <= 30.0) {
        [self finishWithBestIfNeeded];
        return;
    }

    // Otherwise allow up to 3.5s for CoreLocation to refine coarse initial estimates
    if (!self.refinementScheduled) {
        self.refinementScheduled = YES;
        __weak typeof(self) weakSelf = self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3500 * NSEC_PER_MSEC)),
                       dispatch_get_main_queue(), ^{
            [weakSelf finishWithBestIfNeeded];
        });
    }
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    (void)manager;
    if (error.code == kCLErrorDenied) {
        [self finishWithOk:0 denied:1 lat:0 lng:0 acc:-1];
    }
    // Transient kCLErrorLocationUnknown: keep waiting until timeout
}

@end

AiraPayMacLocationResult airapay_macos_get_location(int timeout_seconds) {
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    __block AiraPayLocationFetcher *fetcher = [[AiraPayLocationFetcher alloc] initWithSemaphore:sem];

    dispatch_async(dispatch_get_main_queue(), ^{
        [fetcher start];
    });

    int secs = timeout_seconds > 0 ? timeout_seconds : 10;
    dispatch_time_t deadline = dispatch_time(DISPATCH_TIME_NOW, (int64_t)secs * NSEC_PER_SEC);
    long waitRes = dispatch_semaphore_wait(sem, deadline);

    if (waitRes != 0) {
        dispatch_sync(dispatch_get_main_queue(), ^{
            if (!fetcher.finished) {
                if (fetcher.bestLocation) {
                    fetcher.result = (AiraPayMacLocationResult){
                        1,
                        0,
                        fetcher.bestLocation.coordinate.latitude,
                        fetcher.bestLocation.coordinate.longitude,
                        fetcher.bestLocation.horizontalAccuracy
                    };
                }
                fetcher.finished = YES;
                [fetcher.manager stopUpdatingLocation];
                fetcher.manager.delegate = nil;
            }
        });
    }

    AiraPayMacLocationResult out = fetcher.result;
    fetcher = nil;
    return out;
}
