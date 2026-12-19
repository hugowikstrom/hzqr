cmake_minimum_required(VERSION 3.22.1)
project(hzqr CXX C)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# brotli and zstd are not part of Android, so they are built from source.
# Fetched at configure time rather than vendored: the two together are some
# 3 MB of C that would otherwise sit in the repository forever. The first
# build therefore needs network; later ones use the CMake cache.
include(FetchContent)
set(FETCHCONTENT_QUIET OFF)

FetchContent_Declare(brotli
  GIT_REPOSITORY https://github.com/google/brotli.git
  GIT_TAG v1.1.0
  GIT_SHALLOW TRUE)
set(BROTLI_DISABLE_TESTS ON CACHE BOOL "" FORCE)
set(BROTLI_BUILD_TOOLS OFF CACHE BOOL "" FORCE)

FetchContent_Declare(zstd
  GIT_REPOSITORY https://github.com/facebook/zstd.git
  GIT_TAG v1.5.6
  GIT_SHALLOW TRUE
  SOURCE_SUBDIR build/cmake)
set(ZSTD_BUILD_PROGRAMS OFF CACHE BOOL "" FORCE)
set(ZSTD_BUILD_SHARED OFF CACHE BOOL "" FORCE)
set(ZSTD_BUILD_STATIC ON CACHE BOOL "" FORCE)
set(ZSTD_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(ZSTD_LEGACY_SUPPORT OFF CACHE BOOL "" FORCE)

FetchContent_MakeAvailable(brotli zstd)

# The format core, shared verbatim with the command line tool. Referenced in
# place rather than copied — two copies would drift.
set(CORE ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../cpp)

# The two context-mixing codecs, carried in source in the repository: Aurgus
# (letter A, prior compiled in) and DaVinci (letter D). Plain C, no
# dependencies. Their bitstreams are format constants: no -march, and for
# DaVinci -fwrapv -fno-fast-math as its own Makefile has it. Optimised in
# debug builds too — unoptimised, priming Aurgus takes minutes on a phone.
set(CODECS ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../codecs)
set(AURGUS_SRC ${CODECS}/aurgus/aurgus.c ${CODECS}/aurgus/aurgus_prior.c)
set(DAVINCI_SRC ${CODECS}/davinci/hzqr_dv.c)
set_source_files_properties(${AURGUS_SRC} PROPERTIES
  COMPILE_OPTIONS "-std=c11;-O2;-D_POSIX_C_SOURCE=200809L")
set_source_files_properties(${DAVINCI_SRC} PROPERTIES
  COMPILE_OPTIONS "-std=c11;-O3;-fwrapv;-fno-fast-math")

add_library(hzqr SHARED
  ${CORE}/hzqr_core.cpp
  ${AURGUS_SRC}
  ${DAVINCI_SRC}
  jni.cpp)

target_include_directories(hzqr PRIVATE
  ${CORE}
  ${brotli_SOURCE_DIR}/c/include
  ${zstd_SOURCE_DIR}/lib)

target_link_libraries(hzqr
  brotlienc brotlidec brotlicommon
  libzstd_static
  log)
