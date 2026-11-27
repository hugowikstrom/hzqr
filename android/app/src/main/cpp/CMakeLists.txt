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

add_library(hzqr SHARED
  ${CORE}/hzqr_core.cpp
  jni.cpp)

target_include_directories(hzqr PRIVATE
  ${CORE}
  ${brotli_SOURCE_DIR}/c/include
  ${zstd_SOURCE_DIR}/lib)

target_link_libraries(hzqr
  brotlienc brotlidec brotlicommon
  libzstd_static
  log)
