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
@property (nonatomic, assign) AiraPayMacLocationResult result;
@property (nonatomic, assign) BOOL finished;
@property (nonatomic, strong) dispatch_semaphore_t semaphore;
@end

@implementation AiraPayLocationFetcher

- (instancetype)initWithSemaphore:(dispatch_semaphore_t)sem {
    self = [super init];
    if (self) {
        _semaphore = sem;
        _finished = NO;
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

- (void)start {
    if (![CLLocationManager locationServicesEnabled]) {
        [self finishWithOk:0 denied:1 lat:0 lng:0 acc:-1];
        return;
    }

    self.manager = [[CLLocationManager alloc] init];
    self.manager.delegate = self;
    self.manager.desiredAccuracy = kCLLocationAccuracyBest;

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
    } else if (status == kCLAuthorizationStatusAuthorizedAlways) {
        [manager startUpdatingLocation];
    }
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    (void)manager;
    CLLocation *loc = locations.lastObject;
    if (!loc || loc.horizontalAccuracy < 0) return;

    // Ignore stale cached coordinates older than 30 seconds
    if (fabs([loc.timestamp timeIntervalSinceNow]) > 30.0) return;

    [self finishWithOk:1
                denied:0
                   lat:loc.coordinate.latitude
                   lng:loc.coordinate.longitude
                   acc:loc.horizontalAccuracy];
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

    int secs = timeout_seconds > 0 ? timeout_seconds : 8;
    dispatch_time_t deadline = dispatch_time(DISPATCH_TIME_NOW, (int64_t)secs * NSEC_PER_SEC);
    long waitRes = dispatch_semaphore_wait(sem, deadline);

    if (waitRes != 0) {
        dispatch_sync(dispatch_get_main_queue(), ^{
            if (!fetcher.finished) {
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
