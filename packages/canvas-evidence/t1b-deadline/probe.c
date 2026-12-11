// A local feasibility probe for the exact deadline guarantee in req-cp2003.
// This is not the serving writer. The fake one-use grant is valid for 500 ms.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <linux/fs.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

static int64_t now_ns(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t) != 0) { perror("clock_gettime"); exit(2); }
    return (int64_t)t.tv_sec * 1000000000 + t.tv_nsec;
}
static void must(bool success, const char *op) {
    if (!success) { perror(op); exit(2); }
}
static void prepare(int parent, const char *name, const char *bytes) {
    int fd = openat(parent, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
    must(fd >= 0, "openat");
    size_t size = strlen(bytes);
    must(write(fd, bytes, size) == (ssize_t)size, "write");
    must(fsync(fd) == 0, "fsync(file)");
    must(close(fd) == 0, "close");
}
int main(int argc, char **argv) {
    if (argc != 3) return 2;
    int parent = open(argv[1], O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    must(parent >= 0, "open(parent)");
    int lock = openat(parent, "owner.lock", O_CREAT | O_NOFOLLOW | O_RDWR, 0600);
    must(lock >= 0, "openat(lock)");
    int64_t lock_requested = now_ns();
    must(flock(lock, LOCK_EX) == 0, "flock");
    int64_t lock_acquired = now_ns();
    if (strcmp(argv[2], "read") == 0) {
        int fd = openat(parent, "design.canvas.layout.json", O_RDONLY | O_NOFOLLOW);
        must(fd >= 0, "openat(read)");
        char buf[256] = {0};
        ssize_t n = read(fd, buf, sizeof(buf)-1);
        must(n >= 0, "read");
        printf("reader_requested_ns=%" PRId64 " reader_acquired_ns=%" PRId64 " persisted=%s\n",
               lock_requested, lock_acquired, buf);
        must(close(fd) == 0, "close");
    } else {
        prepare(parent, "design.canvas.layout.json", "{\"version\":1,\"positions\":[]}\n");
        prepare(parent, ".replacement", "{\"version\":1,\"positions\":[{\"key\":[\"section\",\"Main\"],\"x\":1,\"y\":2}]}\n");
        int64_t deadline = now_ns() + (strcmp(argv[2], "expired") == 0 ? 0 : 500000000);
        // Last possible user-space validation, after all preparation. No
        // async callback, I/O, logging, or deliberate delay between this
        // check and invoking renameat2.
        int64_t checked = now_ns();
        bool admitted = checked < deadline;
        int rc = admitted ? syscall(SYS_renameat2, parent, ".replacement",
                                      parent, "design.canvas.layout.json", 0) : -1;
        int64_t returned = now_ns();
        if (admitted) must(rc == 0, "renameat2");
        must(fsync(parent) == 0, "fsync(parent)");
        printf("deadline_ns=%" PRId64 " checked_ns=%" PRId64 " returned_ns=%" PRId64 " admitted=%d rename_rc=%d\n",
               deadline, checked, returned, admitted, rc);
    }
    must(flock(lock, LOCK_UN) == 0, "flock(unlock)");
    must(close(lock) == 0, "close(lock)");
    must(close(parent) == 0, "close(parent)");
    return 0;
}
