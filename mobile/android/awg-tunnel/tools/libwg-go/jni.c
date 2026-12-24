//go:build android

/* SPDX-License-Identifier: Apache-2.0
 *
 * Copyright © 2017-2021 Jason A. Donenfeld <Jason@zx2c4.com>. All Rights Reserved.
 */

#include <jni.h>
#include <stdlib.h>
#include <string.h>
#include <fcntl.h>
#include <unistd.h>

struct go_string { const char *str; long n; };
extern int awgTurnOn(struct go_string ifname, int tun_fd, struct go_string settings);
extern void awgTurnOff(int handle);
extern int awgGetSocketV4(int handle);
extern int awgGetSocketV6(int handle);
extern char *awgGetConfig(int handle);
extern char *awgVersion();
extern void awgTrackStart();
extern void awgTrackStop();
extern char *awgTrackSnapshot();

typedef struct {
	JavaVM *vm;
	jobject target;
	jmethodID owner, protect;
} callbacks;

extern int awgTurnOnApps(int fd, struct go_string json, void *ctx);

static JNIEnv *get_env(callbacks *cb, int *attached)
{
	JNIEnv *env = NULL;
	*attached = 0;
	if ((*cb->vm)->GetEnv(cb->vm, (void **)&env, JNI_VERSION_1_6) == JNI_OK)
		return env;
	if ((*cb->vm)->AttachCurrentThread(cb->vm, &env, NULL) != JNI_OK)
		return NULL;
	*attached = 1;
	return env;
}

int app_attach(void *ctx)
{
	int attached;
	return get_env(ctx, &attached) ? attached : -1;
}

void app_detach(void *ctx)
{
	callbacks *cb = ctx;
	(*cb->vm)->DetachCurrentThread(cb->vm);
}

int app_call(void *ctx, int protect, int a, int b, int c, int d, int e)
{
	callbacks *cb = ctx;
	int attached;
	JNIEnv *env = get_env(cb, &attached);
	if (!env) return -1;
	int result = protect
		? (*env)->CallBooleanMethod(env, cb->target, cb->protect, a)
		: (*env)->CallIntMethod(env, cb->target, cb->owner, a, b, c, d, e);
	if ((*env)->ExceptionCheck(env)) {
		(*env)->ExceptionClear(env);
		result = -1;
	}
	if (attached) (*cb->vm)->DetachCurrentThread(cb->vm);
	return result;
}

void app_release(void *ctx)
{
	callbacks *cb = ctx;
	int attached;
	JNIEnv *env = get_env(cb, &attached);
	if (env) (*env)->DeleteGlobalRef(env, cb->target);
	if (attached) (*cb->vm)->DetachCurrentThread(cb->vm);
	free(cb);
}

JNIEXPORT jint JNICALL Java_org_amnezia_awg_GoBackend_awgTurnOnApps(JNIEnv *env, jclass c, jint tun_fd, jstring json, jobject target)
{
	callbacks *cb = calloc(1, sizeof(*cb));
	if (!cb) return -1;
	jclass cls = (*env)->GetObjectClass(env, target);
	if (!cls || (*env)->GetJavaVM(env, &cb->vm) != JNI_OK) goto fail;
	cb->owner = (*env)->GetMethodID(env, cls, "ownerUid", "(IIIII)I");
	if (!cb->owner) goto fail;
	cb->protect = (*env)->GetMethodID(env, cls, "protectSocket", "(I)Z");
	if (!cb->protect) goto fail;
	cb->target = (*env)->NewGlobalRef(env, target);
	if (!cb->target) goto fail;
	const char *str = (*env)->GetStringUTFChars(env, json, NULL);
	if (!str) goto fail;
	int fd = fcntl(tun_fd, F_DUPFD_CLOEXEC, 0);
	int ret = -1;
	if (fd >= 0)
		ret = awgTurnOnApps(fd, (struct go_string){str, (*env)->GetStringUTFLength(env, json)}, cb);
	(*env)->ReleaseStringUTFChars(env, json, str);
	if (ret >= 0) return ret;
fail:
	if (cb->target) (*env)->DeleteGlobalRef(env, cb->target);
	free(cb);
	return -1;
}

JNIEXPORT jint JNICALL Java_org_amnezia_awg_GoBackend_awgTurnOn(JNIEnv *env, jclass c, jstring ifname, jint tun_fd, jstring settings)
{
	const char *ifname_str = (*env)->GetStringUTFChars(env, ifname, 0);
	size_t ifname_len = (*env)->GetStringUTFLength(env, ifname);
	const char *settings_str = (*env)->GetStringUTFChars(env, settings, 0);
	size_t settings_len = (*env)->GetStringUTFLength(env, settings);
	int ret = awgTurnOn((struct go_string){
		.str = ifname_str,
		.n = ifname_len
	}, tun_fd, (struct go_string){
		.str = settings_str,
		.n = settings_len
	});
	(*env)->ReleaseStringUTFChars(env, ifname, ifname_str);
	(*env)->ReleaseStringUTFChars(env, settings, settings_str);
	return ret;
}

JNIEXPORT void JNICALL Java_org_amnezia_awg_GoBackend_awgTurnOff(JNIEnv *env, jclass c, jint handle)
{
	awgTurnOff(handle);
}

JNIEXPORT jint JNICALL Java_org_amnezia_awg_GoBackend_awgGetSocketV4(JNIEnv *env, jclass c, jint handle)
{
	return awgGetSocketV4(handle);
}

JNIEXPORT jint JNICALL Java_org_amnezia_awg_GoBackend_awgGetSocketV6(JNIEnv *env, jclass c, jint handle)
{
	return awgGetSocketV6(handle);
}

JNIEXPORT jstring JNICALL Java_org_amnezia_awg_GoBackend_awgGetConfig(JNIEnv *env, jclass c, jint handle)
{
	jstring ret;
	char *config = awgGetConfig(handle);
	if (!config)
		return NULL;
	ret = (*env)->NewStringUTF(env, config);
	free(config);
	return ret;
}

JNIEXPORT jstring JNICALL Java_org_amnezia_awg_GoBackend_awgVersion(JNIEnv *env, jclass c)
{
	jstring ret;
	char *version = awgVersion();
	if (!version)
		return NULL;
	ret = (*env)->NewStringUTF(env, version);
	free(version);
	return ret;
}

/* vampn: учёт соединений в туннеле для «тестировать VPN» (flowtrack.go) */
JNIEXPORT void JNICALL Java_org_amnezia_awg_GoBackend_awgTrackStart(JNIEnv *env, jclass c)
{
	awgTrackStart();
}

JNIEXPORT void JNICALL Java_org_amnezia_awg_GoBackend_awgTrackStop(JNIEnv *env, jclass c)
{
	awgTrackStop();
}

JNIEXPORT jstring JNICALL Java_org_amnezia_awg_GoBackend_awgTrackSnapshot(JNIEnv *env, jclass c)
{
	jstring ret;
	char *snapshot = awgTrackSnapshot();
	if (!snapshot)
		return NULL;
	ret = (*env)->NewStringUTF(env, snapshot);
	free(snapshot);
	return ret;
}
