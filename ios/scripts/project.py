"""Regenerate the small dependency-free Xcode project."""
from pathlib import Path
import hashlib
import json

ios = Path(__file__).resolve().parents[1]
version = json.loads((ios / "version.json").read_text(encoding="utf-8"))
project = ios / "Klass.xcodeproj"
project.mkdir(exist_ok=True)
objects = {}

def encode(value):
    if isinstance(value, dict):
        return "{ " + " ".join(f"{key} = {encode(item)};" for key, item in value.items()) + " }"
    if isinstance(value, list):
        return "( " + ", ".join(encode(item) for item in value) + " )"
    return json.dumps(str(value))

def add(identity, kind, **fields):
    key = hashlib.sha256(identity.encode()).hexdigest()[:24].upper()
    objects[key] = dict(isa=kind, **fields)
    return key

sources = ["KlassApp.swift", "Interface.swift", "Browser.swift", "Transfers.swift", "LessonFiles.swift"]
resources = ["Web", "bridge.js", "mobile.js", "mobile.css", "Assets.xcassets"]
files = {name: add(name, "PBXFileReference", path=name, sourceTree="<group>") for name in sources + resources + ["Info.plist"]}
objects[files["Web"]]["lastKnownFileType"] = "folder"
product = add("product", "PBXFileReference", explicitFileType="wrapper.application", path="klass.app", sourceTree="BUILT_PRODUCTS_DIR")
group = add("group", "PBXGroup", path="Klass", children=list(files.values()), sourceTree="<group>")
products = add("products", "PBXGroup", name="Products", children=[product], sourceTree="<group>")
root = add("root", "PBXGroup", children=[group, products], sourceTree="<group>")

def phase(kind, names):
    refs = [add("build " + name, "PBXBuildFile", fileRef=files[name]) for name in names]
    return add(kind, kind, files=refs, buildActionMask=2147483647, runOnlyForDeploymentPostprocessing=0)

phases = [phase("PBXSourcesBuildPhase", sources), phase("PBXResourcesBuildPhase", resources)]
def configurations(name, settings):
    ids = []
    for config in ["Debug", "Release"]:
        values = dict(settings)
        if config == "Debug":
            values.update(SWIFT_ACTIVE_COMPILATION_CONDITIONS="DEBUG", SWIFT_OPTIMIZATION_LEVEL="-Onone")
        ids.append(add(name + config, "XCBuildConfiguration", name=config, buildSettings=values))
    return add(name, "XCConfigurationList", buildConfigurations=ids, defaultConfigurationName="Release", defaultConfigurationIsVisible=0)

project_config = configurations("project config", dict(SDKROOT="iphoneos", IPHONEOS_DEPLOYMENT_TARGET="27.3"))
target_config = configurations("target config", dict(PRODUCT_NAME="klass", PRODUCT_BUNDLE_IDENTIFIER="app.klass.lecture",
    ALWAYS_SEARCH_USER_PATHS="NO", SWIFT_VERSION="5.0", TARGETED_DEVICE_FAMILY="1,2", INFOPLIST_FILE="Klass/Info.plist",
    ASSETCATALOG_COMPILER_APPICON_NAME="AppIcon", CODE_SIGN_STYLE="Automatic",
    MARKETING_VERSION=version["version"], CURRENT_PROJECT_VERSION=version["build"], SUPPORTED_PLATFORMS="iphoneos iphonesimulator"))
target = add("target", "PBXNativeTarget", buildConfigurationList=target_config, buildPhases=phases,
    buildRules=[], dependencies=[], name="klass", productName="klass", productReference=product,
    productType="com.apple.product-type.application")
project_id = add("project", "PBXProject", buildConfigurationList=project_config, compatibilityVersion="Xcode 14.0",
    developmentRegion="zh-Hans", knownRegions=["zh-Hans","Base","en"], mainGroup=root, productRefGroup=products,
    projectDirPath="", projectRoot="", targets=[target])
header = "// !$*UTF8*$!\n{ archiveVersion = 1; classes = {}; objectVersion = 56; objects = {\n"
(project / "project.pbxproj").write_text(encoding="utf-8", newline="\n", data=header + "\n".join(f"  {key} = {encode(value)};" for key,value in objects.items())
    + f"\n}}; rootObject = {project_id}; }}\n")
