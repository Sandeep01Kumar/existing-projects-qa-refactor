# Technical Specification

# 1. Introduction

This Technical Specification document defines the requirements, architecture, and implementation guidelines for a Python 3 Flask-based address geocoding application. The project involves developing a web service capable of processing, validating, and geocoding address data, with primary focus on Ohio address records.

## 1.1 Executive Summary

### 1.1.1 Project Overview

The Address Geocoding Service is a Python 3 Flask application designed to provide robust address processing capabilities including parsing, validation, normalization, and geocoding of U.S. addresses. The application is being developed to handle batch and single-address processing workflows, with an initial focus on Ohio-based address data.

| Aspect | Description |
|--------|-------------|
| Project Type | Greenfield Flask Application Development |
| Technology Stack | Python 3, Flask Framework |
| Primary Function | Address Geocoding and Validation Service |
| Initial Data Scope | Ohio Address Records |

### 1.1.2 Core Business Problem

Organizations frequently need to convert human-readable addresses into structured, validated data with geographic coordinates for various business applications including:

- Location-based service delivery optimization
- Address validation and deduplication for data quality
- Geographic analysis and mapping integrations
- Logistics and routing system integration

The sample data in `geoaddress-50-csv.csv` demonstrates common address data quality challenges that this system must address:

| Data Quality Challenge | Example from Dataset | Required Solution |
|------------------------|----------------------|-------------------|
| Inconsistent Casing | "MANSFIELD" vs "Mansfield" | Case normalization |
| Whitespace Variations | Inconsistent spacing around commas | Whitespace trimming |
| ZIP Format Inconsistency | 5-digit vs 9-digit (ZIP+4) formats | ZIP normalization |
| Embedded Delimiters | Commas within quoted address strings | RFC-4180 compliant parsing |

### 1.1.3 Key Stakeholders and Users

| Stakeholder Group | Role | Primary Interests |
|-------------------|------|-------------------|
| Application Developers | Primary users of API endpoints | Clean API design, comprehensive documentation |
| Data Operations Teams | Batch processing of address datasets | Reliable CSV ingestion, error reporting |
| System Integrators | Integration with enterprise systems | RESTful interfaces, standard data formats |
| Quality Assurance | Validation of system behavior | Consistent output, proper error handling |

### 1.1.4 Business Value Proposition

The Address Geocoding Service delivers value through:

1. **Data Quality Improvement** — Automated normalization and validation of address data reduces manual data cleansing efforts
2. **Operational Efficiency** — Batch processing capabilities enable high-volume address processing workflows
3. **Integration Readiness** — RESTful API design facilitates integration with existing enterprise applications
4. **Scalability** — Flask-based architecture supports horizontal scaling for increased load demands

## 1.2 System Overview

### 1.2.1 Project Context

#### Business Context and Market Positioning

The application serves as a foundational microservice for address data management within an enterprise ecosystem. Address geocoding is a critical capability for organizations operating in logistics, real estate, insurance, healthcare, and government sectors where accurate location data drives business decisions.

#### Current System Status

> **Important Note:** The source repository contains no existing Node.js server implementation. The repository consists solely of:
> - `.git/` directory (version control metadata)
> - `geoaddress-50-csv.csv` (sample address data file)

Based on repository analysis, this project represents **greenfield development** of a Flask application. The sample data file provides the specification for expected input formats and data characteristics that the new system must handle.

#### Integration with Existing Enterprise Landscape

The Flask application is designed to operate as an independent microservice with the following integration characteristics:

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        WEB[Web Applications]
        MOB[Mobile Applications]
        INT[Internal Systems]
    end
    
    subgraph FlaskApp["Address Geocoding Service"]
        API[REST API Layer]
        PROC[Address Processor]
        VAL[Validation Engine]
        NORM[Normalizer]
    end
    
    subgraph External["External Services"]
        GEO[Geocoding Provider API]
        DB[(Data Store)]
    end
    
    WEB --> API
    MOB --> API
    INT --> API
    API --> PROC
    PROC --> VAL
    PROC --> NORM
    PROC --> GEO
    API --> DB
```

### 1.2.2 High-Level Description

#### Primary System Capabilities

The Address Geocoding Service provides the following core capabilities:

| Capability | Description | Priority |
|------------|-------------|----------|
| CSV Ingestion | Parse RFC-4180 compliant CSV files with embedded delimiters | High |
| Address Parsing | Extract address components from single-string format | High |
| Data Normalization | Standardize casing, whitespace, and ZIP code formats | High |
| Address Validation | Validate state codes, ZIP formats, and address completeness | High |
| Geocoding | Convert addresses to geographic coordinates | High |
| Batch Processing | Process multiple addresses in single request | Medium |
| Error Reporting | Detailed error information for invalid addresses | Medium |

#### Major System Components

```mermaid
flowchart LR
    subgraph Input["Input Layer"]
        CSV[CSV File Upload]
        JSON[JSON API Request]
    end
    
    subgraph Processing["Processing Layer"]
        PARSE[Address Parser]
        VALID[Validator]
        NORMAL[Normalizer]
        GEOCODE[Geocoder]
    end
    
    subgraph Output["Output Layer"]
        RESP[API Response]
        ERR[Error Reports]
    end
    
    CSV --> PARSE
    JSON --> PARSE
    PARSE --> VALID
    VALID --> NORMAL
    NORMAL --> GEOCODE
    GEOCODE --> RESP
    VALID --> ERR
```

| Component | Responsibility | Key Functions |
|-----------|---------------|---------------|
| Input Layer | Accept address data in multiple formats | CSV parsing, JSON deserialization |
| Address Parser | Extract structured components from address strings | Street, city, state, ZIP extraction |
| Validator | Verify address data completeness and format | State code validation, ZIP format checking |
| Normalizer | Standardize address data format | Case normalization, whitespace trimming |
| Geocoder | Convert addresses to coordinates | External API integration, response handling |
| Output Layer | Format and return results | JSON responses, error formatting |

#### Core Technical Approach

The application follows a layered architecture pattern implemented in Python 3 using the Flask microframework:

1. **RESTful API Design** — Standard HTTP methods and JSON payloads for all endpoints
2. **Pipeline Processing** — Sequential processing stages (parse → validate → normalize → geocode)
3. **Error Handling** — Comprehensive error capture and reporting at each processing stage
4. **Stateless Operation** — No session state; each request processed independently
5. **External Service Integration** — Pluggable geocoding provider interface

### 1.2.3 Success Criteria

#### Measurable Objectives

| Objective | Target Metric | Measurement Method |
|-----------|---------------|-------------------|
| CSV Parsing Accuracy | 100% successful parse of RFC-4180 compliant files | Automated test suite |
| Address Parsing Rate | Parse all 50 sample addresses without error | Test with `geoaddress-50-csv.csv` |
| Normalization Consistency | Uniform output format for all valid addresses | Output format validation |
| API Response Time | < 500ms for single address requests | Performance testing |
| Batch Processing | Handle minimum 50 addresses per request | Load testing |

#### Critical Success Factors

1. **Accurate Address Parsing** — System must correctly handle address strings with embedded commas within quoted CSV fields
2. **Robust Normalization** — Consistent output regardless of input casing or whitespace variations
3. **Graceful Error Handling** — Invalid addresses return meaningful error information without system failure
4. **API Compatibility** — RESTful endpoints compatible with standard HTTP clients

#### Key Performance Indicators (KPIs)

| KPI | Description | Target |
|-----|-------------|--------|
| Parse Success Rate | Percentage of addresses successfully parsed | ≥ 99% |
| Validation Coverage | Percentage of data quality issues detected | ≥ 95% |
| Geocoding Accuracy | Percentage of addresses successfully geocoded | ≥ 90% |
| API Availability | System uptime percentage | ≥ 99.5% |
| Error Response Clarity | Percentage of errors with actionable messages | 100% |

## 1.3 Scope

### 1.3.1 In-Scope

#### Core Features and Functionalities

**Must-Have Capabilities:**

| Feature | Description | Acceptance Criteria |
|---------|-------------|---------------------|
| CSV File Upload | Accept and parse CSV files containing address data | Successfully parse `geoaddress-50-csv.csv` |
| Single Address API | Process individual address via JSON API | Return parsed, validated, geocoded result |
| Batch Address API | Process multiple addresses in single request | Handle 50+ addresses per request |
| Address Validation | Validate address completeness and format | Detect missing/malformed components |
| Data Normalization | Standardize address formatting | Consistent casing, whitespace, ZIP format |
| Geocoding Integration | Convert addresses to lat/lon coordinates | Return coordinates with confidence score |
| Error Reporting | Return detailed error information | Actionable error messages for each failure |

**Primary User Workflows:**

```mermaid
flowchart TD
    subgraph Workflow1["Single Address Geocoding"]
        A1[Submit Address] --> A2[Parse Address]
        A2 --> A3[Validate]
        A3 --> A4[Normalize]
        A4 --> A5[Geocode]
        A5 --> A6[Return Result]
    end
    
    subgraph Workflow2["Batch CSV Processing"]
        B1[Upload CSV] --> B2[Parse File]
        B2 --> B3[Process Each Row]
        B3 --> B4[Aggregate Results]
        B4 --> B5[Return Batch Result]
    end
```

**Essential Integrations:**

| Integration Point | Type | Purpose |
|-------------------|------|---------|
| Geocoding Provider API | Outbound | Convert addresses to coordinates |
| Client Applications | Inbound | Accept address processing requests |
| Logging System | Outbound | Record processing events and errors |

**Key Technical Requirements:**

- Python 3.x runtime environment
- Flask web framework
- RFC-4180 compliant CSV parsing
- JSON request/response format
- RESTful API design principles
- Comprehensive error handling

#### Implementation Boundaries

**System Boundaries:**

| Boundary | Included | Excluded |
|----------|----------|----------|
| Address Format | Single-line comma-separated (street, city, state, ZIP) | Multi-line, international formats |
| Geographic Scope | United States addresses (initial: Ohio) | International addresses |
| Input Formats | CSV files, JSON API requests | XML, proprietary formats |
| Output Formats | JSON responses | XML, CSV output |

**User Groups Covered:**

- API consumers (developers integrating with the service)
- Batch processing users (data operations teams)
- System administrators (deployment and monitoring)

**Geographic/Market Coverage:**

- Initial implementation: Ohio addresses (based on sample data in `geoaddress-50-csv.csv`)
- Architecture supports expansion to all U.S. states

**Data Domains Included:**

| Data Element | Format | Example from Sample Data |
|--------------|--------|--------------------------|
| Street Address | Free text with abbreviations | "3505 Wittmer Rd" |
| City | Title case text | "Mansfield" |
| State | Two-letter abbreviation | "OH" |
| ZIP Code | 5-digit or ZIP+4 format | "44903" or "44903-9722" |

### 1.3.2 Out-of-Scope

#### Explicitly Excluded Features

| Excluded Feature | Rationale |
|------------------|-----------|
| Address Autocomplete | Not required for batch/validation use case |
| Reverse Geocoding | Coordinates to address conversion not in scope |
| Address History/Versioning | No persistence requirements defined |
| User Authentication | Service designed for internal/trusted use |
| Rate Limiting | Infrastructure concern, not application scope |
| Caching Layer | Optimization deferred to future phase |

#### Future Phase Considerations

| Potential Future Feature | Phase | Dependency |
|--------------------------|-------|------------|
| Multi-state Expansion | Phase 2 | Validation rules per state |
| International Address Support | Phase 3 | International geocoding provider |
| Address Standardization (USPS) | Phase 2 | USPS API integration |
| Persistent Storage | Phase 2 | Database selection |
| Authentication/Authorization | Phase 2 | Security requirements |
| Response Caching | Phase 2 | Performance profiling |

#### Integration Points Not Covered

- USPS Address Standardization API
- Database persistence layer
- Message queue integration
- Event streaming platforms
- Third-party data enrichment services

#### Unsupported Use Cases

| Use Case | Reason for Exclusion |
|----------|---------------------|
| Real-time address autocomplete | Latency requirements exceed scope |
| Address change notification | No persistence or subscription model |
| Coordinate-based address lookup | Reverse geocoding not included |
| International address processing | Data scope limited to U.S. |
| PO Box address handling | Not present in sample data |
| Military address (APO/FPO) | Not present in sample data |

---

#### References

- `geoaddress-50-csv.csv` — Sample address data file containing 50 Ohio address records; used to derive input format specifications, data quality requirements, and geographic scope
- `.git/` — Repository metadata; confirmed repository name (`existing-projects-qa-refactor`) and commit history (single commit: "Add files via upload")

# 2. Product Requirements

## 2.1 Feature Catalog

This section documents the discrete, testable features of the Address Geocoding Service. Each feature is assigned a unique identifier, categorized, and prioritized based on the system requirements derived from the technical specification and sample data characteristics.

### 2.1.1 Feature Overview

The Address Geocoding Service comprises eight core features organized into three functional layers:

```mermaid
flowchart TB
    subgraph Input["Input Layer"]
        F001[F-001: CSV Upload]
        F002[F-002: Single Address API]
        F003[F-003: Batch Address API]
    end
    
    subgraph Processing["Processing Layer"]
        F004[F-004: Address Parsing]
        F005[F-005: Address Validation]
        F006[F-006: Data Normalization]
        F007[F-007: Geocoding Integration]
    end
    
    subgraph CrossCutting["Cross-Cutting"]
        F008[F-008: Error Reporting]
    end
    
    F001 --> F004
    F002 --> F004
    F003 --> F004
    F004 --> F005
    F005 --> F006
    F006 --> F007
    F005 -.-> F008
    F006 -.-> F008
    F007 -.-> F008
```

| Feature ID | Feature Name | Category | Priority | Status |
|------------|--------------|----------|----------|--------|
| F-001 | CSV File Upload & Parsing | Input Processing | Critical | Proposed |
| F-002 | Single Address API | API Endpoint | Critical | Proposed |
| F-003 | Batch Address API | API Endpoint | Critical | Proposed |
| F-004 | Address Parsing | Processing Layer | Critical | Proposed |
| F-005 | Address Validation | Processing Layer | Critical | Proposed |
| F-006 | Data Normalization | Processing Layer | Critical | Proposed |
| F-007 | Geocoding Integration | External Integration | Critical | Proposed |
| F-008 | Error Reporting | Cross-cutting | High | Proposed |

---

### 2.1.2 Feature F-001: CSV File Upload & Parsing

#### Feature Metadata

| Attribute | Value |
|-----------|-------|
| Feature ID | F-001 |
| Feature Name | CSV File Upload & Parsing |
| Category | Input Processing |
| Priority Level | Critical |
| Status | Proposed |

#### Description

**Overview:**
Accept and parse RFC-4180 compliant CSV files containing address data. The feature must handle embedded delimiters (commas within quoted values) and various data quality inconsistencies present in real-world address datasets.

**Business Value:**
Enables batch processing of address datasets, reducing manual data entry and supporting high-volume data migration and cleansing workflows. Data operations teams can process entire address files in a single operation.

**User Benefits:**
- Upload complete address datasets for batch processing
- Automatic handling of CSV formatting complexities
- Detailed feedback on file parsing issues

**Technical Context:**
The sample data file `geoaddress-50-csv.csv` demonstrates the expected input format: single-column CSV with quoted address strings containing internal commas. The parser must comply with RFC-4180 specifications to correctly handle embedded delimiters.

#### Data Quality Challenges

| Challenge | Example from Dataset | Required Solution |
|-----------|---------------------|-------------------|
| Inconsistent Casing | "MANSFIELD" vs "Mansfield" | Case normalization |
| Whitespace Variations | Spaces around commas | Whitespace trimming |
| ZIP Format Inconsistency | "44903" vs "44903-9722" | ZIP normalization |
| Embedded Delimiters | Commas within quoted strings | RFC-4180 parsing |

#### Dependencies

| Dependency Type | Description |
|-----------------|-------------|
| Prerequisite Features | None (input layer feature) |
| System Dependencies | Python 3 CSV library |
| External Dependencies | None |
| Integration Requirements | Flask file upload handling |

---

### 2.1.3 Feature F-002: Single Address API

#### Feature Metadata

| Attribute | Value |
|-----------|-------|
| Feature ID | F-002 |
| Feature Name | Single Address API |
| Category | API Endpoint |
| Priority Level | Critical |
| Status | Proposed |

#### Description

**Overview:**
Process individual addresses submitted via JSON API endpoint. Provides real-time address parsing, validation, normalization, and geocoding for single-address requests.

**Business Value:**
Enables real-time address validation for customer-facing applications, reducing data quality issues at the point of entry and supporting location-based service delivery.

**User Benefits:**
- Immediate feedback on address validity
- Standardized address output for downstream systems
- Geographic coordinates for mapping integration

**Technical Context:**
RESTful endpoint accepting JSON payload with address string, returning structured JSON response containing parsed components, normalized values, and geographic coordinates.

#### Dependencies

| Dependency Type | Description |
|-----------------|-------------|
| Prerequisite Features | F-004, F-005, F-006, F-007 |
| System Dependencies | Flask framework, JSON libraries |
| External Dependencies | Geocoding Provider API |
| Integration Requirements | RESTful interface design |

---

### 2.1.4 Feature F-003: Batch Address API

#### Feature Metadata

| Attribute | Value |
|-----------|-------|
| Feature ID | F-003 |
| Feature Name | Batch Address API |
| Category | API Endpoint |
| Priority Level | Critical |
| Status | Proposed |

#### Description

**Overview:**
Process multiple addresses in a single API request. Accepts array of address strings and returns aggregated results for all addresses, supporting high-volume processing workflows.

**Business Value:**
Reduces API call overhead for bulk processing scenarios, improving throughput and reducing network latency for high-volume address processing operations.

**User Benefits:**
- Efficient batch processing without multiple API calls
- Aggregated results with per-address status
- Reduced integration complexity for bulk operations

**Technical Context:**
RESTful endpoint accepting JSON array payload, processing each address through the full pipeline, and returning consolidated results with individual status for each address.

#### Dependencies

| Dependency Type | Description |
|-----------------|-------------|
| Prerequisite Features | F-002, F-004, F-005, F-006, F-007 |
| System Dependencies | Flask framework, JSON libraries |
| External Dependencies | Geocoding Provider API |
| Integration Requirements | Array payload handling |

---

### 2.1.5 Feature F-004: Address Parsing

#### Feature Metadata

| Attribute | Value |
|-----------|-------|
| Feature ID | F-004 |
| Feature Name | Address Parsing |
| Category | Processing Layer |
| Priority Level | Critical |
| Status | Proposed |

#### Description

**Overview:**
Extract structured components from single-line address strings. Parse comma-separated address format into discrete fields: street address, city, state, and ZIP code.

**Business Value:**
Foundation for all address processing operations. Accurate component extraction enables downstream validation, normalization, and geocoding functions.

**User Benefits:**
- Automated extraction of address components
- Consistent parsing regardless of input variations
- Clear identification of parsing failures

**Technical Context:**
Input format based on `geoaddress-50-csv.csv`: "street, city, state, ZIP" pattern. Must handle street addresses containing directional indicators, route numbers, and abbreviations.

#### Expected Data Elements

| Element | Format | Examples from Sample Data |
|---------|--------|---------------------------|
| Street | Free text with abbreviations | "3505 Wittmer Rd", "2607 State Route 603" |
| City | Title case text | "Mansfield", "Butler", "Bellville" |
| State | Two-letter abbreviation | "OH" |
| ZIP | 5-digit or ZIP+4 | "44903", "44903-9722" |

#### Dependencies

| Dependency Type | Description |
|-----------------|-------------|
| Prerequisite Features | None (core utility) |
| System Dependencies | Python string processing |
| External Dependencies | None |
| Integration Requirements | Standardized output schema |

---

### 2.1.6 Feature F-005: Address Validation

#### Feature Metadata

| Attribute | Value |
|-----------|-------|
| Feature ID | F-005 |
| Feature Name | Address Validation |
| Category | Processing Layer |
| Priority Level | Critical |
| Status | Proposed |

#### Description

**Overview:**
Verify address completeness and format. Validate that all required components are present and conform to expected formats (state codes, ZIP patterns).

**Business Value:**
Data quality assurance at the processing layer ensures only valid addresses proceed to geocoding, reducing external API costs and improving overall data quality.

**User Benefits:**
- Early detection of incomplete addresses
- Clear validation error messages
- Confidence in data quality for downstream use

**Technical Context:**
Validation rules include: state code verification (valid U.S. two-letter abbreviations), ZIP format checking (5-digit or ZIP+4 pattern), and required component verification.

#### Validation Rules

| Rule Type | Description | Pattern/Criteria |
|-----------|-------------|------------------|
| State Code | Valid U.S. state abbreviation | Two-letter alpha code |
| ZIP Format | Valid ZIP code pattern | `^\d{5}(-\d{4})?$` |
| Required Fields | All components present | Street, City, State, ZIP |
| Component Length | Non-empty values | Length > 0 after trim |

#### Dependencies

| Dependency Type | Description |
|-----------------|-------------|
| Prerequisite Features | F-004 (Address Parser) |
| System Dependencies | Python regex library |
| External Dependencies | None |
| Integration Requirements | Error schema definition |

---

### 2.1.7 Feature F-006: Data Normalization

#### Feature Metadata

| Attribute | Value |
|-----------|-------|
| Feature ID | F-006 |
| Feature Name | Data Normalization |
| Category | Processing Layer |
| Priority Level | Critical |
| Status | Proposed |

#### Description

**Overview:**
Standardize address data format to ensure consistent output regardless of input variations. Apply case normalization, whitespace trimming, and ZIP format standardization.

**Business Value:**
Consistent data format for downstream systems eliminates format-related integration issues and enables reliable address matching and deduplication.

**User Benefits:**
- Uniform address format for all outputs
- Elimination of casing and whitespace inconsistencies
- Standardized ZIP code representation

**Technical Context:**
Normalization operations address data quality challenges observed in `geoaddress-50-csv.csv`: inconsistent casing (MANSFIELD vs Mansfield), whitespace variations, and mixed ZIP formats.

#### Normalization Operations

| Operation | Input Example | Output Example |
|-----------|---------------|----------------|
| Case Normalization | "MANSFIELD" | "Mansfield" |
| Whitespace Trimming | " Mansfield , OH " | "Mansfield, OH" |
| ZIP Standardization | "44903-9722" | zip5: "44903", zip4: "9722" |
| Whitespace Collapsing | "Main  Street" | "Main Street" |

#### Output Schema

| Field | Type | Description |
|-------|------|-------------|
| street_norm | string | Normalized street address |
| city_norm | string | Normalized city name |
| state_norm | string | Uppercase state code |
| zip5 | string | 5-digit ZIP code |
| zip4 | string | 4-digit ZIP extension (if present) |

#### Dependencies

| Dependency Type | Description |
|-----------------|-------------|
| Prerequisite Features | F-004, F-005 |
| System Dependencies | Python string processing |
| External Dependencies | None |
| Integration Requirements | Output schema definition |

---

### 2.1.8 Feature F-007: Geocoding Integration

#### Feature Metadata

| Attribute | Value |
|-----------|-------|
| Feature ID | F-007 |
| Feature Name | Geocoding Integration |
| Category | External Integration |
| Priority Level | Critical |
| Status | Proposed |

#### Description

**Overview:**
Convert normalized addresses to geographic coordinates (latitude/longitude) through integration with external geocoding provider APIs (SmartyStreets, Google Maps, Nominatim).

**Business Value:**
Geographic coordinates enable location-based services, mapping integrations, logistics optimization, and spatial analysis applications.

**User Benefits:**
- Accurate geographic coordinates for each address
- Confidence scores indicating geocoding quality
- Provider-agnostic interface for flexibility

**Technical Context:**
Pluggable geocoding provider interface supporting multiple providers. Normalized addresses from F-006 ensure optimal geocoding accuracy.

#### Output Schema

| Field | Type | Description |
|-------|------|-------------|
| latitude | float | Geographic latitude coordinate |
| longitude | float | Geographic longitude coordinate |
| provider | string | Geocoding provider identifier |
| confidence | float | Match confidence score (0.0-1.0) |
| match_type | string | Match precision level |

#### Dependencies

| Dependency Type | Description |
|-----------------|-------------|
| Prerequisite Features | F-006 (Normalizer) |
| System Dependencies | HTTP client library |
| External Dependencies | Geocoding Provider API |
| Integration Requirements | API key management |

---

### 2.1.9 Feature F-008: Error Reporting

#### Feature Metadata

| Attribute | Value |
|-----------|-------|
| Feature ID | F-008 |
| Feature Name | Error Reporting |
| Category | Cross-cutting |
| Priority Level | High |
| Status | Proposed |

#### Description

**Overview:**
Provide detailed, actionable error information for all address processing failures. Capture errors at each processing stage with contextual information for troubleshooting.

**Business Value:**
Actionable error messages enable rapid data correction, reducing support burden and improving user self-service capabilities.

**User Benefits:**
- Clear identification of specific issues
- Row-level error tracking for batch operations
- Actionable guidance for error resolution

**Technical Context:**
Structured error objects capture stage of failure, raw input value, error type, and human-readable message. All processing components emit errors through a consistent interface.

#### Error Schema

| Field | Type | Description |
|-------|------|-------------|
| row_index | integer | Position in batch (null for single) |
| raw_value | string | Original input value |
| error_type | string | Error classification code |
| message | string | Human-readable error description |
| stage | string | Processing stage where error occurred |

#### Error Types

| Error Type | Description | Stage |
|------------|-------------|-------|
| parse_error | Unable to extract components | Parsing |
| invalid_state | Unrecognized state code | Validation |
| invalid_zip | Malformed ZIP code | Validation |
| missing_component | Required field absent | Validation |
| normalization_error | Unable to normalize value | Normalization |
| geocoding_error | Geocoding request failed | Geocoding |
| geocoding_no_match | Address not found | Geocoding |

#### Dependencies

| Dependency Type | Description |
|-----------------|-------------|
| Prerequisite Features | None (cross-cutting) |
| System Dependencies | Logging framework |
| External Dependencies | None |
| Integration Requirements | Error schema consistency |

---

## 2.2 Functional Requirements Tables

This section details the specific functional requirements for each feature, including acceptance criteria, technical specifications, and validation rules.

### 2.2.1 F-001 Requirements: CSV File Upload & Parsing

| Req ID | Description | Priority | Complexity |
|--------|-------------|----------|------------|
| F-001-RQ-001 | Accept CSV file upload via HTTP POST | Must-Have | Low |
| F-001-RQ-002 | Parse RFC-4180 compliant CSV format | Must-Have | Medium |
| F-001-RQ-003 | Handle embedded delimiters in quoted fields | Must-Have | Medium |
| F-001-RQ-004 | Return parse results as JSON array | Must-Have | Low |
| F-001-RQ-005 | Report row-level parsing errors | Must-Have | Medium |

#### F-001-RQ-001: Accept CSV File Upload

| Attribute | Specification |
|-----------|---------------|
| Description | Accept CSV file upload via HTTP POST multipart/form-data |
| Acceptance Criteria | Endpoint accepts file upload and returns acknowledgment |
| Input Parameters | File: CSV file (multipart/form-data) |
| Output/Response | JSON: { status, record_count, processing_id } |
| Performance Criteria | Accept files up to 10MB within 5 seconds |
| Data Requirements | Content-Type: multipart/form-data |

#### F-001-RQ-002: Parse RFC-4180 Compliant CSV

| Attribute | Specification |
|-----------|---------------|
| Description | Parse CSV files conforming to RFC-4180 specification |
| Acceptance Criteria | Successfully parse `geoaddress-50-csv.csv` |
| Input Parameters | CSV file content |
| Output/Response | Array of parsed address strings |
| Performance Criteria | Parse 1000 rows in < 1 second |
| Validation Rules | Proper handling of CRLF line endings |

#### F-001-RQ-003: Handle Embedded Delimiters

| Attribute | Specification |
|-----------|---------------|
| Description | Correctly parse quoted values containing commas |
| Acceptance Criteria | Preserve commas within quoted address strings |
| Input Parameters | Quoted CSV field with embedded commas |
| Output/Response | Complete address string without truncation |
| Business Rules | Double quotes within values escaped as "" |

---

### 2.2.2 F-002 Requirements: Single Address API

| Req ID | Description | Priority | Complexity |
|--------|-------------|----------|------------|
| F-002-RQ-001 | Accept JSON request with address string | Must-Have | Low |
| F-002-RQ-002 | Return structured JSON response | Must-Have | Low |
| F-002-RQ-003 | Process through full pipeline | Must-Have | High |
| F-002-RQ-004 | Return appropriate HTTP status codes | Must-Have | Low |
| F-002-RQ-005 | Meet response time SLA | Should-Have | Medium |

#### F-002-RQ-001: Accept JSON Request

| Attribute | Specification |
|-----------|---------------|
| Description | Accept JSON payload with single address string |
| Acceptance Criteria | Parse valid JSON and extract address field |
| Input Parameters | JSON: { "address": "street, city, state, zip" } |
| Output/Response | Acknowledgment and processing result |
| Data Requirements | Content-Type: application/json |
| Security Requirements | Input sanitization, max length validation |

#### F-002-RQ-003: Process Through Full Pipeline

| Attribute | Specification |
|-----------|---------------|
| Description | Execute complete processing pipeline on address |
| Acceptance Criteria | Return parsed, validated, normalized, geocoded result |
| Input Parameters | Address string |
| Output/Response | Structured address with coordinates |
| Performance Criteria | < 500ms total response time |
| Data Requirements | All four address components extracted |

#### F-002-RQ-005: Response Time SLA

| Attribute | Specification |
|-----------|---------------|
| Description | Meet single-address response time target |
| Acceptance Criteria | 95th percentile response < 500ms |
| Performance Criteria | Target: < 500ms (excluding geocoding) |
| Business Rules | Geocoding latency dependent on provider |

---

### 2.2.3 F-003 Requirements: Batch Address API

| Req ID | Description | Priority | Complexity |
|--------|-------------|----------|------------|
| F-003-RQ-001 | Accept JSON array of addresses | Must-Have | Low |
| F-003-RQ-002 | Process minimum 50 addresses per request | Must-Have | Medium |
| F-003-RQ-003 | Return individual status per address | Must-Have | Medium |
| F-003-RQ-004 | Aggregate batch statistics | Should-Have | Low |
| F-003-RQ-005 | Continue processing on individual failures | Must-Have | Medium |

#### F-003-RQ-002: Batch Capacity

| Attribute | Specification |
|-----------|---------------|
| Description | Handle batch requests of 50+ addresses |
| Acceptance Criteria | Process all 50 addresses from sample data |
| Input Parameters | JSON array of address strings |
| Output/Response | Array of processed results |
| Performance Criteria | Complete 50-address batch within 30 seconds |
| Data Requirements | Maximum batch size: 1000 addresses |

#### F-003-RQ-005: Fault Tolerance

| Attribute | Specification |
|-----------|---------------|
| Description | Continue processing when individual addresses fail |
| Acceptance Criteria | Failed addresses don't halt batch processing |
| Input Parameters | Batch with mix of valid/invalid addresses |
| Output/Response | Results for all addresses (success or error) |
| Business Rules | Each address processed independently |

---

### 2.2.4 F-004 Requirements: Address Parsing

| Req ID | Description | Priority | Complexity |
|--------|-------------|----------|------------|
| F-004-RQ-001 | Extract street address component | Must-Have | Medium |
| F-004-RQ-002 | Extract city component | Must-Have | Medium |
| F-004-RQ-003 | Extract state component | Must-Have | Low |
| F-004-RQ-004 | Extract ZIP code component | Must-Have | Low |
| F-004-RQ-005 | Handle street abbreviations | Must-Have | Medium |
| F-004-RQ-006 | Handle state route designations | Should-Have | Medium |

#### F-004-RQ-001: Street Extraction

| Attribute | Specification |
|-----------|---------------|
| Description | Extract street address from address string |
| Acceptance Criteria | Correctly parse "3505 Wittmer Rd" from sample |
| Input Parameters | Full address string |
| Output/Response | Street address component |
| Validation Rules | Non-empty string required |
| Business Rules | Include house number and street name |

#### F-004-RQ-005: Handle Abbreviations

| Attribute | Specification |
|-----------|---------------|
| Description | Parse addresses with standard abbreviations |
| Acceptance Criteria | Handle Rd, St, Ave, Dr, Trl, Blvd, Ct |
| Input Parameters | Address with abbreviated street type |
| Output/Response | Complete street including abbreviation |
| Data Requirements | Reference: USPS Publication 28 abbreviations |

#### F-004-RQ-006: State Route Handling

| Attribute | Specification |
|-----------|---------------|
| Description | Parse addresses with state route designations |
| Acceptance Criteria | Handle "2607 State Route 603" format |
| Input Parameters | Address with route designation |
| Output/Response | Complete street with route information |
| Business Rules | "State Route", "SR", "Route" variations |

---

### 2.2.5 F-005 Requirements: Address Validation

| Req ID | Description | Priority | Complexity |
|--------|-------------|----------|------------|
| F-005-RQ-001 | Validate state code format | Must-Have | Low |
| F-005-RQ-002 | Validate ZIP code format | Must-Have | Low |
| F-005-RQ-003 | Verify required components present | Must-Have | Low |
| F-005-RQ-004 | Generate validation error details | Must-Have | Medium |
| F-005-RQ-005 | Support validation-only mode | Could-Have | Low |

#### F-005-RQ-001: State Code Validation

| Attribute | Specification |
|-----------|---------------|
| Description | Verify state code is valid U.S. abbreviation |
| Acceptance Criteria | Accept "OH", reject "XX" |
| Input Parameters | Two-character state code |
| Output/Response | Boolean valid/invalid |
| Validation Rules | Match against 50 U.S. states + territories |
| Data Requirements | State code lookup table |

#### F-005-RQ-002: ZIP Code Validation

| Attribute | Specification |
|-----------|---------------|
| Description | Verify ZIP code matches expected pattern |
| Acceptance Criteria | Accept "44903" and "44903-9722" |
| Input Parameters | ZIP code string |
| Output/Response | Boolean valid/invalid |
| Validation Rules | Pattern: `^\d{5}(-\d{4})?$` |
| Business Rules | Both 5-digit and ZIP+4 valid |

---

### 2.2.6 F-006 Requirements: Data Normalization

| Req ID | Description | Priority | Complexity |
|--------|-------------|----------|------------|
| F-006-RQ-001 | Normalize city name casing | Must-Have | Low |
| F-006-RQ-002 | Normalize state code to uppercase | Must-Have | Low |
| F-006-RQ-003 | Trim leading/trailing whitespace | Must-Have | Low |
| F-006-RQ-004 | Split ZIP into 5-digit and extension | Must-Have | Low |
| F-006-RQ-005 | Collapse multiple internal spaces | Should-Have | Low |

#### F-006-RQ-001: City Case Normalization

| Attribute | Specification |
|-----------|---------------|
| Description | Convert city names to consistent case |
| Acceptance Criteria | "MANSFIELD" → "Mansfield" |
| Input Parameters | City name string |
| Output/Response | Title-cased city name |
| Business Rules | Title Case conversion |

#### F-006-RQ-004: ZIP Splitting

| Attribute | Specification |
|-----------|---------------|
| Description | Separate ZIP into base and extension |
| Acceptance Criteria | "44903-9722" → zip5: "44903", zip4: "9722" |
| Input Parameters | Complete ZIP code |
| Output/Response | Separate zip5 and zip4 fields |
| Business Rules | zip4 null if not present in input |

---

### 2.2.7 F-007 Requirements: Geocoding Integration

| Req ID | Description | Priority | Complexity |
|--------|-------------|----------|------------|
| F-007-RQ-001 | Call external geocoding API | Must-Have | High |
| F-007-RQ-002 | Return latitude/longitude coordinates | Must-Have | Low |
| F-007-RQ-003 | Include confidence score | Should-Have | Medium |
| F-007-RQ-004 | Handle geocoding failures gracefully | Must-Have | Medium |
| F-007-RQ-005 | Support configurable provider | Should-Have | High |

#### F-007-RQ-001: External API Call

| Attribute | Specification |
|-----------|---------------|
| Description | Call geocoding provider API with address |
| Acceptance Criteria | Successfully call provider and parse response |
| Input Parameters | Normalized address components |
| Output/Response | Geographic coordinates |
| Performance Criteria | Timeout: 5 seconds per request |
| Security Requirements | API key secure storage |

#### F-007-RQ-003: Confidence Score

| Attribute | Specification |
|-----------|---------------|
| Description | Return match confidence from provider |
| Acceptance Criteria | Confidence score 0.0-1.0 range |
| Input Parameters | Provider response |
| Output/Response | Normalized confidence value |
| Business Rules | Provider-specific mapping to standard scale |

---

### 2.2.8 F-008 Requirements: Error Reporting

| Req ID | Description | Priority | Complexity |
|--------|-------------|----------|------------|
| F-008-RQ-001 | Capture parsing errors | Must-Have | Low |
| F-008-RQ-002 | Capture validation errors | Must-Have | Low |
| F-008-RQ-003 | Capture geocoding errors | Must-Have | Medium |
| F-008-RQ-004 | Include original input in errors | Must-Have | Low |
| F-008-RQ-005 | Provide actionable error messages | Must-Have | Medium |

#### F-008-RQ-005: Actionable Messages

| Attribute | Specification |
|-----------|---------------|
| Description | Error messages guide user to resolution |
| Acceptance Criteria | 100% of errors have actionable messages |
| Input Parameters | Error context |
| Output/Response | Human-readable guidance |
| Business Rules | Include what's wrong and how to fix |

---

## 2.3 Feature Relationships

### 2.3.1 Feature Dependency Map

The following diagram illustrates the dependency relationships between features:

```mermaid
flowchart LR
    subgraph InputFeatures["Input Features"]
        F001["F-001\nCSV Upload"]
        F002["F-002\nSingle API"]
        F003["F-003\nBatch API"]
    end
    
    subgraph CorePipeline["Core Processing Pipeline"]
        F004["F-004\nParsing"]
        F005["F-005\nValidation"]
        F006["F-006\nNormalization"]
        F007["F-007\nGeocoding"]
    end
    
    subgraph Support["Support Features"]
        F008["F-008\nError Reporting"]
    end
    
    F001 --> F004
    F002 --> F004
    F003 --> F004
    F004 --> F005
    F005 --> F006
    F006 --> F007
    
    F004 -.-> F008
    F005 -.-> F008
    F006 -.-> F008
    F007 -.-> F008
```

### 2.3.2 Dependency Matrix

| Feature | Depends On | Depended By |
|---------|------------|-------------|
| F-001 | None | F-003 |
| F-002 | F-004, F-005, F-006, F-007 | None |
| F-003 | F-001, F-002, F-004, F-005, F-006, F-007 | None |
| F-004 | None | F-002, F-003, F-005 |
| F-005 | F-004 | F-002, F-003, F-006 |
| F-006 | F-004, F-005 | F-002, F-003, F-007 |
| F-007 | F-006 | F-002, F-003 |
| F-008 | None | All features |

### 2.3.3 Integration Points

| Integration Point | Type | Features | Description |
|-------------------|------|----------|-------------|
| Geocoding Provider API | Outbound | F-007 | External API for coordinate lookup |
| Client Applications | Inbound | F-001, F-002, F-003 | HTTP API consumers |
| Logging System | Outbound | F-008 | Error and event logging |

### 2.3.4 Shared Components

| Component | Used By | Purpose |
|-----------|---------|---------|
| Address Parser Module | F-001, F-002, F-003, F-004 | Extract components from strings |
| Validation Engine | F-002, F-003, F-005 | Format and completeness checks |
| Normalizer Module | F-002, F-003, F-006 | Data standardization |
| Error Handler | All Features | Consistent error capture |
| HTTP Client | F-007 | External API communication |

### 2.3.5 Common Services

| Service | Description | Consuming Features |
|---------|-------------|-------------------|
| Request Validation | Input payload validation | F-001, F-002, F-003 |
| Response Formatting | JSON response structure | F-002, F-003, F-008 |
| Configuration Management | Settings and API keys | F-007 |
| Logging Service | Structured logging | All Features |

---

## 2.4 Implementation Considerations

### 2.4.1 Technical Constraints

| Constraint | Impact | Affected Features |
|------------|--------|-------------------|
| Python 3.x Runtime | Framework and library selection | All |
| Flask Framework | Web layer architecture | F-001, F-002, F-003 |
| Stateless Operation | No session state between requests | All |
| JSON-only Output | No XML/CSV response format | F-002, F-003 |
| U.S. Addresses Only | State/ZIP validation rules | F-005 |
| Single-line Format | Parsing logic constraints | F-004 |

### 2.4.2 Performance Requirements

| Feature | Metric | Target | Measurement |
|---------|--------|--------|-------------|
| F-001 | File Parse Time | < 1s per 1000 rows | Automated testing |
| F-002 | Response Time | < 500ms | Performance testing |
| F-003 | Batch Capacity | ≥ 50 addresses | Load testing |
| F-004 | Parse Success Rate | ≥ 99% | Test with sample data |
| F-005 | Validation Coverage | ≥ 95% | Quality metrics |
| F-007 | Geocoding Accuracy | ≥ 90% | Provider benchmarks |

### 2.4.3 Scalability Considerations

| Feature | Scalability Factor | Mitigation Strategy |
|---------|-------------------|---------------------|
| F-001 | Large file uploads | Streaming parser |
| F-003 | Batch size limits | Configurable maximum |
| F-007 | Geocoding API rate limits | Request throttling |
| All | Concurrent requests | Flask process workers |

### 2.4.4 Security Implications

| Feature | Security Concern | Mitigation |
|---------|------------------|------------|
| F-001 | Malicious file upload | File type validation |
| F-002, F-003 | Input injection | Input sanitization |
| F-007 | API key exposure | Environment variables |
| F-008 | Sensitive data in logs | PII redaction |

### 2.4.5 Maintenance Requirements

| Feature | Maintenance Activity | Frequency |
|---------|---------------------|-----------|
| F-005 | State code list updates | As needed |
| F-007 | Geocoding provider changes | Configuration |
| F-008 | Error message improvements | Continuous |
| All | Dependency updates | Monthly |

---

## 2.5 Traceability Matrix

### 2.5.1 Feature to Specification Traceability

| Feature ID | Tech Spec Section | Acceptance Criteria Source |
|------------|-------------------|---------------------------|
| F-001 | 1.3.1 Core Features | Successfully parse `geoaddress-50-csv.csv` |
| F-002 | 1.3.1 Core Features | Return parsed, validated, geocoded result |
| F-003 | 1.3.1 Core Features | Handle 50+ addresses per request |
| F-004 | 1.2.2 System Components | Extract all four address components |
| F-005 | 1.3.1 Core Features | Detect missing/malformed components |
| F-006 | 1.3.1 Core Features | Consistent casing, whitespace, ZIP format |
| F-007 | 1.3.1 Core Features | Return coordinates with confidence score |
| F-008 | 1.3.1 Core Features | Actionable error messages for each failure |

### 2.5.2 Requirements to KPI Mapping

| Requirement | KPI | Target |
|-------------|-----|--------|
| F-001-RQ-002 | Parse Success Rate | ≥ 99% |
| F-002-RQ-005 | API Response Time | < 500ms |
| F-003-RQ-002 | Batch Processing | ≥ 50 addresses |
| F-005-RQ-003 | Validation Coverage | ≥ 95% |
| F-007-RQ-002 | Geocoding Accuracy | ≥ 90% |
| F-008-RQ-005 | Error Response Clarity | 100% |

### 2.5.3 Feature to Sample Data Mapping

| Feature | Sample Data Characteristic | Test Scenario |
|---------|---------------------------|---------------|
| F-001 | 50 records with embedded commas | Parse all rows successfully |
| F-004 | Street variations (Rd, Route) | Extract all component types |
| F-005 | OH state code, ZIP+4 format | Validate sample addresses |
| F-006 | Mixed casing, ZIP formats | Normalize all 50 addresses |

---

## 2.6 Assumptions and Constraints

### 2.6.1 Assumptions

| ID | Assumption | Impact |
|----|------------|--------|
| A-001 | Input addresses follow "street, city, state, ZIP" format | Parsing logic design |
| A-002 | All addresses are U.S.-based | Validation rule scope |
| A-003 | Geocoding provider API is available | External dependency |
| A-004 | Python 3.8+ runtime available | Library compatibility |
| A-005 | Network connectivity for geocoding | Feature availability |

### 2.6.2 Constraints

| ID | Constraint | Source |
|----|------------|--------|
| C-001 | No authentication required | Tech Spec 1.3.2 |
| C-002 | No caching layer implementation | Tech Spec 1.3.2 |
| C-003 | JSON-only response format | Tech Spec 1.3.1 |
| C-004 | No reverse geocoding | Tech Spec 1.3.2 |
| C-005 | No international addresses | Tech Spec 1.3.2 |

---

## 2.7 References

### 2.7.1 Source Files

| File | Purpose in Requirements |
|------|------------------------|
| `geoaddress-50-csv.csv` | Sample data defining input format, data quality challenges, geographic scope, and acceptance test fixture |

### 2.7.2 Technical Specification Sections

| Section | Content Used |
|---------|--------------|
| 1.1 Executive Summary | Business context, stakeholders, value proposition |
| 1.2 System Overview | Architecture, components, success criteria, KPIs |
| 1.3 Scope | Feature definitions, acceptance criteria, exclusions |

### 2.7.3 Related Documents

| Document | Relationship |
|----------|--------------|
| Section 3: Architecture | Technical design for feature implementation |
| Section 4: API Specification | Detailed endpoint definitions for F-002, F-003 |
| Section 5: Data Model | Schema definitions for F-004, F-006, F-008 |

# 3. Technology Stack

This section documents the comprehensive technology choices for the Address Geocoding Service, a Python Flask application that processes, validates, normalizes, and geocodes U.S. addresses. All technology selections are justified based on system requirements, performance constraints, and integration needs identified in the technical specification.

## 3.1 Programming Languages

### 3.1.1 Primary Language: Python 3

| Attribute | Specification |
|-----------|---------------|
| **Language** | Python 3 |
| **Minimum Version** | 3.9 |
| **Recommended Version** | 3.11 or 3.12 |
| **Platform** | Backend / Server |

#### Version Selection Rationale

The Python 3.9+ minimum requirement is mandated by Flask 3.1.x compatibility. According to the Flask documentation, "Flask supports Python 3.9 and newer," and the 3.1.0 release explicitly dropped support for Python 3.8. Python 3.11 or 3.12 is recommended for optimal performance improvements and enhanced security features.

#### Language Justification

| Selection Criterion | Justification |
|---------------------|---------------|
| **Framework Compatibility** | Flask 3.1.x requires Python 3.9+ as documented in official release notes |
| **Type Safety** | Native type hints support enhances code maintainability and IDE assistance |
| **Ecosystem Depth** | Rich library ecosystem for address parsing (`usaddress`), geocoding (`geopy`), and CSV processing |
| **CSV Processing** | Built-in `csv` module provides RFC-4180 compliant parsing required for F-001 feature |
| **String Processing** | Robust string manipulation capabilities for address normalization (F-006) |
| **Async Support** | Native `asyncio` support for potential future async geocoding operations |

#### Constraints and Dependencies

| Constraint | Source | Impact |
|------------|--------|--------|
| Python 3.9+ runtime required | Flask 3.1.x dependency | Deployment environment must provide compatible Python version |
| No Python 2.x support | Framework requirements | All code must use Python 3 syntax exclusively |
| CPython implementation preferred | Library compatibility | PyPy may work but is not the primary test target |

### 3.1.2 Language Version Compatibility Matrix

```mermaid
flowchart TD
    subgraph PythonVersions["Python Version Support"]
        PY39["Python 3.9 ✓<br/>Minimum Supported"]
        PY310["Python 3.10 ✓<br/>Fully Supported"]
        PY311["Python 3.11 ✓<br/>Recommended"]
        PY312["Python 3.12 ✓<br/>Latest Stable"]
        PY38["Python 3.8 ✗<br/>Not Supported"]
    end
    
    subgraph FlaskSupport["Flask 3.1.x Requirements"]
        FL["Flask 3.1.2"]
    end
    
    FL --> PY39
    FL --> PY310
    FL --> PY311
    FL --> PY312
    FL -.-x PY38
```

## 3.2 Frameworks & Libraries

### 3.2.1 Core Framework: Flask

| Attribute | Specification |
|-----------|---------------|
| **Framework** | Flask |
| **Version** | ≥ 3.1.0 (Current: 3.1.2) |
| **Release Date** | August 19, 2025 (3.1.2) |
| **License** | BSD-3-Clause |

#### Framework Description

Flask is a lightweight WSGI web application framework. As stated in the official documentation, "It is designed to make getting started quick and easy, with the ability to scale up to complex applications." Flask provides suggestions but doesn't enforce dependencies or project layout, making it ideal for microservice architectures.

#### Selection Justification

| Requirement | How Flask Addresses It |
|-------------|------------------------|
| **Microservice Architecture** | Lightweight footprint ideal for single-purpose services (Section 1.2.1) |
| **RESTful API Design** | Native support for routing, HTTP methods, and JSON responses |
| **Stateless Operation** | No session state enforcement aligns with C-001 constraint |
| **JSON-only Output** | Built-in `jsonify()` function for C-003 constraint compliance |
| **Extensibility** | Pluggable architecture supports geocoding provider integration (F-007) |

#### Flask 3.1.x Key Features

| Feature | Benefit |
|---------|---------|
| Per-request `max_content_length` | Enhanced file upload control for F-001 CSV processing |
| `MAX_FORM_MEMORY_SIZE` config | Memory protection against large file attacks |
| UTF-8 encoding default | Consistent text handling for address data |
| Partitioned cookie support (CHIPS) | Future-ready security capabilities |

### 3.2.2 Flask Core Dependencies

Flask 3.1.x automatically installs the following dependencies with updated minimum versions:

| Library | Version | Purpose |
|---------|---------|---------|
| **Werkzeug** | ≥ 3.1.0 | WSGI utilities, routing, request/response handling |
| **Jinja2** | ≥ 3.1.2 | Template engine (error pages, admin views) |
| **ItsDangerous** | ≥ 2.2.0 | Cryptographic signing for secure data serialization |
| **Click** | ≥ 8.1.3 | CLI interface for Flask commands |
| **Blinker** | ≥ 1.9.0 | Signal support for event handling |
| **MarkupSafe** | ≥ 2.1.0 | Safe string handling, XSS prevention |

### 3.2.3 Supporting Libraries

#### Address Processing Libraries

| Library | Version | Purpose | Feature Mapping |
|---------|---------|---------|-----------------|
| **usaddress** | ≥ 0.5.10 | U.S. address string parsing | F-004: Address Parsing |
| **geopy** | ≥ 2.4.1 | Geocoding client library | F-007: Geocoding Integration |

#### HTTP and Network Libraries

| Library | Version | Purpose | Feature Mapping |
|---------|---------|---------|-----------------|
| **requests** | ≥ 2.31.0 | HTTP client for external APIs | F-007: External API calls |
| **urllib3** | ≥ 2.0.0 | Connection pooling, retry logic | Performance optimization |

#### Utility Libraries

| Library | Version | Purpose | Feature Mapping |
|---------|---------|---------|-----------------|
| **python-dotenv** | ≥ 1.0.0 | Environment variable management | Configuration, API keys |

### 3.2.4 Compatibility Requirements

```mermaid
flowchart LR
    subgraph CoreStack["Core Application Stack"]
        FLASK["Flask 3.1.x"]
        WERK["Werkzeug 3.1.x"]
        JINJA["Jinja2 3.1.x"]
    end
    
    subgraph AddressStack["Address Processing"]
        USADDR["usaddress 0.5.x"]
        GEOPY["geopy 2.4.x"]
    end
    
    subgraph Runtime["Runtime Environment"]
        PY["Python 3.9+"]
        GUNI["Gunicorn 23.x"]
    end
    
    PY --> FLASK
    FLASK --> WERK
    FLASK --> JINJA
    FLASK --> USADDR
    FLASK --> GEOPY
    GUNI --> FLASK
```

## 3.3 Open Source Dependencies

### 3.3.1 Production Dependencies

The following table documents all third-party open-source libraries required for production deployment:

| Package | Version | License | Registry | Purpose |
|---------|---------|---------|----------|---------|
| Flask | ≥3.1.0 | BSD-3 | PyPI | Web framework |
| Werkzeug | ≥3.1.0 | BSD-3 | PyPI | WSGI utilities |
| Jinja2 | ≥3.1.2 | BSD-3 | PyPI | Template engine |
| ItsDangerous | ≥2.2.0 | BSD-3 | PyPI | Security utilities |
| Click | ≥8.1.3 | BSD-3 | PyPI | CLI framework |
| Blinker | ≥1.9.0 | MIT | PyPI | Signal support |
| MarkupSafe | ≥2.1.0 | BSD-3 | PyPI | Safe markup |
| usaddress | ≥0.5.10 | MIT | PyPI | Address parsing |
| geopy | ≥2.4.1 | MIT | PyPI | Geocoding client |
| requests | ≥2.31.0 | Apache-2.0 | PyPI | HTTP client |
| gunicorn | ≥23.0.0 | MIT | PyPI | WSGI server |
| python-dotenv | ≥1.0.0 | BSD-3 | PyPI | Environment config |

### 3.3.2 Development Dependencies

| Package | Version | License | Purpose |
|---------|---------|---------|---------|
| pytest | ≥8.0.0 | MIT | Testing framework |
| pytest-flask | ≥1.3.0 | MIT | Flask test utilities |
| pytest-cov | ≥4.1.0 | MIT | Coverage reporting |
| black | ≥24.0.0 | MIT | Code formatting |
| flake8 | ≥7.0.0 | MIT | Linting |
| mypy | ≥1.8.0 | MIT | Type checking |

### 3.3.3 Requirements Files

#### Production Requirements (`requirements.txt`)

```
# Core Framework

Flask>=3.1.0

#### Address Processing

usaddress>=0.5.10
geopy>=2.4.1

#### HTTP Client

requests>=2.31.0

#### Production Server

gunicorn>=23.0.0

#### Configuration

python-dotenv>=1.0.0
```

#### Development Requirements (`requirements-dev.txt`)

```
# Include production dependencies

-r requirements.txt

#### Testing

pytest>=8.0.0
pytest-flask>=1.3.0
pytest-cov>=4.1.0

#### Code Quality

black>=24.0.0
flake8>=7.0.0
mypy>=1.8.0
```

### 3.3.4 Dependency Security Considerations

| Concern | Mitigation | Implementation |
|---------|------------|----------------|
| Known vulnerabilities | Regular dependency scanning | Dependabot or Snyk integration |
| Supply chain attacks | Package hash verification | `pip install --require-hashes` |
| Version pinning | Lock file management | `pip-tools` or `poetry.lock` |
| License compliance | License audit | FOSSA or similar tooling |

## 3.4 Third-Party Services

### 3.4.1 External Geocoding Providers

The system implements a pluggable geocoding provider interface (F-007) supporting multiple external services:

```mermaid
flowchart TB
    subgraph Application["Address Geocoding Service"]
        GEOCODER["Geocoding Interface"]
        ADAPTER["Provider Adapter"]
    end
    
    subgraph Providers["External Geocoding Providers"]
        NOM["Nominatim<br/>(OpenStreetMap)<br/>Free Tier"]
        GOOGLE["Google Maps API<br/>Commercial"]
        SMARTY["SmartyStreets<br/>USPS Data"]
        CENSUS["US Census<br/>Government Free"]
    end
    
    GEOCODER --> ADAPTER
    ADAPTER --> NOM
    ADAPTER --> GOOGLE
    ADAPTER --> SMARTY
    ADAPTER --> CENSUS
```

#### Provider Comparison Matrix

| Provider | Cost | Rate Limit | Accuracy | U.S. Coverage | API Key Required |
|----------|------|------------|----------|---------------|------------------|
| **Nominatim** | Free | 1 req/sec | Good | Good | No (User-Agent required) |
| **US Census** | Free | Moderate | Good | Excellent | No |
| **Google Maps** | Paid | High | Excellent | Excellent | Yes |
| **SmartyStreets** | Paid | High | Excellent | Excellent (USPS data) | Yes |

#### Primary Provider: Nominatim (OpenStreetMap)

| Attribute | Value |
|-----------|-------|
| **Provider** | Nominatim |
| **Data Source** | OpenStreetMap |
| **Version** | 5.2.0 (latest release) |
| **Cost** | Free |
| **Rate Limit** | 1 request per second |
| **Terms** | User-Agent required, no bulk geocoding |

As documented in the geopy library, "Nominatim is free, but provides low request limits." For production workloads exceeding free tier limits, commercial providers such as SmartyStreets or Google Maps can be configured via the pluggable provider interface.

#### Fallback Strategy

The recommended provider fallback sequence:
1. **US Census Geocoder** — Free government service for initial attempts
2. **Nominatim (OSM)** — Free fallback for Census failures
3. **Google Maps API** — Commercial fallback for remaining failures

### 3.4.2 API Key Management

Per security requirement F-007-RQ-001, all API keys are managed through environment variables:

| Environment Variable | Provider | Required |
|---------------------|----------|----------|
| `GOOGLE_MAPS_API_KEY` | Google Maps | Optional |
| `SMARTYSTREETS_AUTH_ID` | SmartyStreets | Optional |
| `SMARTYSTREETS_AUTH_TOKEN` | SmartyStreets | Optional |
| `GEOCODING_PROVIDER` | Provider selector | Required |

### 3.4.3 Integration Requirements

| Integration Point | Type | Protocol | Authentication |
|-------------------|------|----------|----------------|
| Geocoding Provider APIs | Outbound REST | HTTPS | API Key / User-Agent |
| Client Applications | Inbound REST | HTTP/HTTPS | None (C-001) |
| Logging System | Internal | Structured JSON | None |

## 3.5 Databases & Storage

### 3.5.1 Phase 1: Stateless Architecture

Based on the technical specification Section 1.3.2 (Out-of-Scope), persistent storage is explicitly excluded from Phase 1 implementation:

| Storage Type | Phase 1 Status | Rationale |
|--------------|----------------|-----------|
| **Database** | Not Implemented | Deferred to Phase 2 |
| **Cache Layer** | Not Implemented | Optimization deferred (C-002) |
| **Session Storage** | Not Implemented | Stateless operation model |
| **File Storage** | Temporary Only | In-memory processing |

### 3.5.2 Data Handling Strategy

```mermaid
flowchart LR
    subgraph Input["Request Input"]
        CSV["CSV Upload<br/>(Temporary)"]
        JSON["JSON Payload<br/>(In-Memory)"]
    end
    
    subgraph Processing["In-Memory Processing"]
        PARSE["Parse"]
        VALIDATE["Validate"]
        NORMALIZE["Normalize"]
        GEOCODE["Geocode"]
    end
    
    subgraph Output["Response Output"]
        RESP["JSON Response"]
    end
    
    CSV --> PARSE
    JSON --> PARSE
    PARSE --> VALIDATE
    VALIDATE --> NORMALIZE
    NORMALIZE --> GEOCODE
    GEOCODE --> RESP
```

#### Current Data Flow Characteristics

| Characteristic | Implementation |
|----------------|----------------|
| **Request Processing** | Synchronous, stateless |
| **Data Persistence** | None — data discarded after response |
| **File Uploads** | Temporary storage, deleted after processing |
| **Session State** | None required (C-001) |

### 3.5.3 Phase 2 Considerations (Future)

Per the technical specification's future phase roadmap, the following storage components are planned for Phase 2:

| Component | Candidate Technologies | Purpose |
|-----------|----------------------|---------|
| **Primary Database** | MongoDB, PostgreSQL | Address record persistence |
| **Cache Layer** | Redis | Geocoding result caching |
| **Session Store** | Redis | Authentication state (if added) |

## 3.6 Development & Deployment

### 3.6.1 Development Tools

#### Virtual Environment

| Tool | Purpose | Command |
|------|---------|---------|
| **venv** | Python virtual environment | `python -m venv .venv` |
| **pip** | Package installer | `pip install -r requirements.txt` |
| **pip-tools** | Dependency pinning | `pip-compile requirements.in` |

#### Code Quality Tools

| Tool | Version | Purpose | Configuration |
|------|---------|---------|---------------|
| **Black** | ≥24.0.0 | Code formatting | `pyproject.toml` |
| **Flake8** | ≥7.0.0 | Linting | `.flake8` |
| **MyPy** | ≥1.8.0 | Static type checking | `mypy.ini` |
| **isort** | ≥5.13.0 | Import sorting | `pyproject.toml` |

#### Development Server

Flask's built-in development server is used exclusively for local development:

```
flask run --debug
```

**Important:** The Flask development server is not suitable for production. As documented in Flask's deployment guide, a production WSGI server is required.

### 3.6.2 Build System

#### Project Structure

```
address-geocoding-service/
├── app/
│   ├── __init__.py           # Flask application factory
│   ├── api/
│   │   ├── __init__.py
│   │   ├── routes.py         # API endpoints
│   │   └── schemas.py        # Request/response schemas
│   ├── services/
│   │   ├── __init__.py
│   │   ├── parser.py         # Address parsing (F-004)
│   │   ├── validator.py      # Validation logic (F-005)
│   │   ├── normalizer.py     # Normalization (F-006)
│   │   └── geocoder.py       # Geocoding interface (F-007)
│   └── utils/
│       ├── __init__.py
│       ├── csv_handler.py    # CSV processing (F-001)
│       └── error_handler.py  # Error reporting (F-008)
├── tests/
│   ├── __init__.py
│   ├── conftest.py           # pytest fixtures
│   ├── test_api.py
│   └── test_services/
├── requirements.txt
├── requirements-dev.txt
├── pyproject.toml
├── Dockerfile
├── docker-compose.yml
└── .github/
    └── workflows/
        └── ci.yml
```

#### Package Management

| File | Purpose |
|------|---------|
| `pyproject.toml` | Project metadata, build configuration |
| `requirements.txt` | Production dependencies |
| `requirements-dev.txt` | Development dependencies |

### 3.6.3 Production WSGI Server: Gunicorn

| Attribute | Value |
|-----------|-------|
| **Server** | Gunicorn |
| **Version** | ≥ 23.0.0 |
| **Release Date** | August 10, 2024 |
| **License** | MIT |
| **Platform** | UNIX-like systems |

#### Server Selection Justification

As stated in the Gunicorn documentation: "Gunicorn 'Green Unicorn' is a Python WSGI HTTP Server for UNIX. It's a pre-fork worker model ported from Ruby's Unicorn project. The Gunicorn server is broadly compatible with various web frameworks, simply implemented, light on server resource usage, and fairly speedy."

| Criterion | Gunicorn Capability |
|-----------|---------------------|
| **Flask Compatibility** | Native WSGI support |
| **Worker Model** | Pre-fork workers for concurrency |
| **Resource Usage** | Lightweight memory footprint |
| **Production Ready** | Production-stable since 2010 |
| **Security** | CVE-2024-1135 fixed in 22.0.0+ |

#### Recommended Configuration

```python
# gunicorn.conf.py

bind = "0.0.0.0:8000"
workers = 2 * cpu_count() + 1
worker_class = "sync"
timeout = 30
keepalive = 2
errorlog = "-"
accesslog = "-"
loglevel = "info"
```

#### Production Architecture

```mermaid
flowchart LR
    subgraph Internet["Internet"]
        CLIENT["Client<br/>Applications"]
    end
    
    subgraph LoadBalancer["Load Balancer"]
        NGINX["Nginx<br/>Reverse Proxy"]
    end
    
    subgraph AppServer["Application Server"]
        GUNI["Gunicorn<br/>WSGI Server"]
        FLASK["Flask<br/>Application"]
    end
    
    subgraph External["External"]
        GEO["Geocoding<br/>Provider API"]
    end
    
    CLIENT --> NGINX
    NGINX --> GUNI
    GUNI --> FLASK
    FLASK --> GEO
```

### 3.6.4 Containerization: Docker

Per the default technology stack specification, Docker is used for containerization:

#### Dockerfile

```dockerfile
FROM python:3.11-slim

WORKDIR /app

#### Install dependencies

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

#### Copy application

COPY app/ ./app/

#### Environment configuration

ENV FLASK_APP=app
ENV FLASK_ENV=production

#### Expose port

EXPOSE 8000

#### Run with Gunicorn

CMD ["gunicorn", "--config", "gunicorn.conf.py", "app:create_app()"]
```

#### Docker Compose (Development)

```yaml
version: '3.8'
services:
  web:
    build: .
    ports:
      - "8000:8000"
    environment:
      - FLASK_ENV=development
      - GEOCODING_PROVIDER=nominatim
    volumes:
      - ./app:/app/app
```

### 3.6.5 CI/CD: GitHub Actions

Per the default technology stack, GitHub Actions provides CI/CD automation:

```mermaid
flowchart LR
    subgraph Trigger["Triggers"]
        PUSH["Push to main"]
        PR["Pull Request"]
    end
    
    subgraph Pipeline["CI/CD Pipeline"]
        LINT["Lint & Format<br/>Check"]
        TYPE["Type<br/>Check"]
        TEST["Unit &<br/>Integration Tests"]
        BUILD["Docker<br/>Build"]
        DEPLOY["Deploy to<br/>Environment"]
    end
    
    PUSH --> LINT
    PR --> LINT
    LINT --> TYPE
    TYPE --> TEST
    TEST --> BUILD
    BUILD --> DEPLOY
```

#### CI Workflow Configuration

| Stage | Tools | Trigger |
|-------|-------|---------|
| **Lint** | Black, Flake8, isort | All pushes/PRs |
| **Type Check** | MyPy | All pushes/PRs |
| **Test** | pytest, pytest-cov | All pushes/PRs |
| **Build** | Docker | Merge to main |
| **Deploy** | Docker, AWS | Merge to main (with approval) |

### 3.6.6 Testing Framework

#### Primary Testing Framework: pytest

| Attribute | Value |
|-----------|-------|
| **Framework** | pytest |
| **Version** | ≥ 8.0.0 |
| **Extensions** | pytest-flask, pytest-cov |

#### Test Categories

| Category | Purpose | Coverage Target |
|----------|---------|-----------------|
| **Unit Tests** | Individual function/method testing | ≥ 90% |
| **Integration Tests** | API endpoint testing | All endpoints |
| **Contract Tests** | Geocoding provider mocking | Provider interfaces |

#### Flask Test Client Integration

```python
import pytest
from app import create_app

@pytest.fixture
def client():
    app = create_app({'TESTING': True})
    with app.test_client() as client:
        yield client
```

## 3.7 Technology Stack Summary

### 3.7.1 Complete Stack Diagram

```mermaid
flowchart TB
    subgraph Client["Client Layer"]
        WEB["Web Applications"]
        API_CLIENT["API Clients"]
    end
    
    subgraph Infrastructure["Infrastructure"]
        DOCKER["Docker Container"]
        NGINX["Nginx<br/>Reverse Proxy"]
    end
    
    subgraph Application["Application Layer"]
        GUNI["Gunicorn 23.x<br/>WSGI Server"]
        FLASK["Flask 3.1.x<br/>Framework"]
        PY["Python 3.11"]
    end
    
    subgraph Libraries["Core Libraries"]
        USADDR["usaddress<br/>Address Parsing"]
        GEOPY["geopy<br/>Geocoding Client"]
        CSV["csv module<br/>File Processing"]
    end
    
    subgraph External["External Services"]
        NOM["Nominatim API"]
        GOOGLE["Google Maps API"]
    end
    
    subgraph DevTools["Development & CI/CD"]
        PYTEST["pytest"]
        GHA["GitHub Actions"]
    end
    
    WEB --> NGINX
    API_CLIENT --> NGINX
    NGINX --> DOCKER
    DOCKER --> GUNI
    GUNI --> FLASK
    FLASK --> PY
    FLASK --> USADDR
    FLASK --> GEOPY
    FLASK --> CSV
    GEOPY --> NOM
    GEOPY --> GOOGLE
    PYTEST --> FLASK
    GHA --> DOCKER
```

### 3.7.2 Version Summary Table

| Component | Category | Version | Status |
|-----------|----------|---------|--------|
| Python | Language | 3.11+ | Required |
| Flask | Framework | ≥ 3.1.0 | Required |
| Werkzeug | WSGI | ≥ 3.1.0 | Auto-installed |
| Gunicorn | Server | ≥ 23.0.0 | Required |
| usaddress | Library | ≥ 0.5.10 | Required |
| geopy | Library | ≥ 2.4.1 | Required |
| pytest | Testing | ≥ 8.0.0 | Development |
| Docker | Container | Latest | Required |
| GitHub Actions | CI/CD | N/A | Required |

### 3.7.3 Security Posture

| Layer | Security Measure | Implementation |
|-------|------------------|----------------|
| **Application** | Input sanitization | F-002, F-003 validation |
| **File Upload** | Type validation, size limits | F-001 constraints |
| **API Keys** | Environment variable storage | F-007 requirement |
| **Logging** | PII redaction | F-008 implementation |
| **Dependencies** | Regular scanning | Dependabot/Snyk |
| **WSGI Server** | Latest security patches | Gunicorn 23.0.0+ |

### 3.7.4 Performance Alignment

| Requirement | Target | Technology Support |
|-------------|--------|-------------------|
| CSV Parse Time | < 1s per 1000 rows | Python csv module, streaming |
| Single Address Response | < 500ms | Flask async-ready, Gunicorn workers |
| Batch Capacity | ≥ 50 addresses | Gunicorn multi-worker configuration |
| Parse Success Rate | ≥ 99% | usaddress library accuracy |
| Geocoding Accuracy | ≥ 90% | Multiple provider fallback |

---

## 3.8 References

#### Technical Specification Sections

- **Section 1.2 System Overview** — Project architecture and system requirements
- **Section 1.3 Scope** — Feature boundaries and exclusions
- **Section 2.1 Feature Catalog** — Feature definitions (F-001 through F-008)
- **Section 2.4 Implementation Considerations** — Technical constraints and performance requirements
- **Section 2.6 Assumptions and Constraints** — Project constraints (C-001 through C-005)

#### Repository Files

- `geoaddress-50-csv.csv` — Sample address data demonstrating input format and data quality characteristics

#### External Documentation

- Flask Documentation (3.1.x): https://flask.palletsprojects.com/
- Flask PyPI: https://pypi.org/project/Flask/
- geopy Documentation: https://geopy.readthedocs.io/
- geopy PyPI: https://pypi.org/project/geopy/
- usaddress Documentation: https://usaddress.readthedocs.io/
- Gunicorn Documentation: https://docs.gunicorn.org/
- Gunicorn PyPI: https://pypi.org/project/gunicorn/

#### Web Searches Conducted

- Flask 3.1 Python latest version 2024 — Version compatibility verification
- geopy usaddress Python library latest version 2024 — Library version verification
- Gunicorn pytest latest version 2024 — Server and testing framework versions

# 4. Process Flowchart

This section provides comprehensive visual documentation of all system workflows, process flows, and state transitions within the Address Geocoding Service. The flowcharts are designed to serve as the definitive reference for understanding how data moves through the system, where decisions are made, and how errors are handled at each processing stage.

## 4.1 HIGH-LEVEL SYSTEM WORKFLOW

### 4.1.1 Overview

The Address Geocoding Service operates as a stateless microservice that processes addresses through a sequential pipeline architecture. All requests follow a deterministic path through parsing, validation, normalization, and geocoding stages, with error reporting available at each stage.

```mermaid
flowchart TB
    subgraph ClientLayer["Client Layer"]
        WEB["Web Applications"]
        MOB["Mobile Applications"]
        INT["Internal Systems"]
    end
    
    subgraph InputLayer["Input Layer"]
        SINGLE["POST /api/address<br/>Single Address API<br/>(F-002)"]
        BATCH["POST /api/addresses<br/>Batch Address API<br/>(F-003)"]
        CSV["POST /api/upload<br/>CSV Upload<br/>(F-001)"]
    end
    
    subgraph ProcessingLayer["Processing Pipeline"]
        PARSE["Address Parser<br/>(F-004)"]
        VALID["Validator<br/>(F-005)"]
        NORM["Normalizer<br/>(F-006)"]
        GEO["Geocoder<br/>(F-007)"]
    end
    
    subgraph ExternalLayer["External Services"]
        CENSUS["US Census<br/>Geocoder"]
        NOM["Nominatim<br/>(OSM)"]
        GOOGLE["Google Maps<br/>API"]
    end
    
    subgraph OutputLayer["Output Layer"]
        RESP["JSON Response"]
        ERR["Error Report<br/>(F-008)"]
    end
    
    WEB --> SINGLE
    WEB --> BATCH
    WEB --> CSV
    MOB --> SINGLE
    MOB --> BATCH
    INT --> BATCH
    INT --> CSV
    
    SINGLE --> PARSE
    BATCH --> PARSE
    CSV --> PARSE
    
    PARSE --> VALID
    VALID --> NORM
    NORM --> GEO
    
    GEO --> CENSUS
    GEO --> NOM
    GEO --> GOOGLE
    
    PARSE -.-> ERR
    VALID -.-> ERR
    NORM -.-> ERR
    GEO -.-> ERR
    
    GEO --> RESP
    ERR --> RESP
```

### 4.1.2 System Boundaries and Actor Interactions

The following diagram illustrates the boundaries between actors, internal systems, and external services:

```mermaid
flowchart LR
    subgraph External["External Actors"]
        direction TB
        USER["End Users"]
        SYSTEM["Client Systems"]
    end
    
    subgraph API["API Boundary"]
        direction TB
        ROUTES["Flask Routes<br/>app/api/routes.py"]
        SCHEMA["Schema Validation<br/>app/api/schemas.py"]
    end
    
    subgraph Core["Processing Core"]
        direction TB
        CSVH["CSV Handler<br/>app/utils/csv_handler.py"]
        PARSER["Parser<br/>app/services/parser.py"]
        VALIDATOR["Validator<br/>app/services/validator.py"]
        NORMALIZER["Normalizer<br/>app/services/normalizer.py"]
        GEOCODER["Geocoder<br/>app/services/geocoder.py"]
    end
    
    subgraph Providers["External Providers"]
        direction TB
        GEOSVC["Geocoding<br/>Provider APIs"]
    end
    
    USER --> ROUTES
    SYSTEM --> ROUTES
    ROUTES --> SCHEMA
    SCHEMA --> CSVH
    SCHEMA --> PARSER
    CSVH --> PARSER
    PARSER --> VALIDATOR
    VALIDATOR --> NORMALIZER
    NORMALIZER --> GEOCODER
    GEOCODER --> GEOSVC
```

### 4.1.3 Request-Response Lifecycle

| Phase | Duration Target | Components | Outputs |
|-------|-----------------|------------|---------|
| Request Reception | < 10ms | Flask Routes, Schema Validation | Validated request payload |
| Parsing | < 50ms per address | parser.py | Structured address components |
| Validation | < 20ms per address | validator.py | Validated status, error list |
| Normalization | < 10ms per address | normalizer.py | Normalized address object |
| Geocoding | < 400ms per address | geocoder.py | Coordinates with confidence |
| Response Formation | < 10ms | routes.py, error_handler.py | JSON response |
| **Total (Single)** | **< 500ms** | Full pipeline | Complete response |
| **Total (Batch 50)** | **< 30s** | Full pipeline × 50 | Aggregated response |

## 4.2 CORE BUSINESS PROCESS WORKFLOWS

### 4.2.1 Single Address Processing Workflow (F-002)

The single address API provides real-time address processing with immediate response. This is the primary workflow for customer-facing applications requiring instant feedback.

```mermaid
flowchart TB
    START((Start)) --> RECEIVE["Receive HTTP POST<br/>/api/address"]
    
    RECEIVE --> VALIDATE_REQ{"Request<br/>Valid?"}
    VALIDATE_REQ -->|No| ERR_400["Return 400<br/>Bad Request"]
    VALIDATE_REQ -->|Yes| EXTRACT["Extract address<br/>from JSON body"]
    
    EXTRACT --> PARSE["PARSE: Split address<br/>into components"]
    
    PARSE --> PARSE_OK{"Parse<br/>Success?"}
    PARSE_OK -->|No| ERR_PARSE["Create parse_error<br/>stage: parsing"]
    PARSE_OK -->|Yes| VALIDATE["VALIDATE: Check<br/>components"]
    
    VALIDATE --> CHECK_STATE{"State<br/>Valid?"}
    CHECK_STATE -->|No| ERR_STATE["Create invalid_state<br/>stage: validation"]
    CHECK_STATE -->|Yes| CHECK_ZIP{"ZIP<br/>Format OK?"}
    
    CHECK_ZIP -->|No| ERR_ZIP["Create invalid_zip<br/>stage: validation"]
    CHECK_ZIP -->|Yes| CHECK_COMPLETE{"All Fields<br/>Present?"}
    
    CHECK_COMPLETE -->|No| ERR_MISSING["Create missing_component<br/>stage: validation"]
    CHECK_COMPLETE -->|Yes| NORMALIZE["NORMALIZE:<br/>Standardize data"]
    
    NORMALIZE --> NORM_OK{"Normalize<br/>Success?"}
    NORM_OK -->|No| ERR_NORM["Create normalization_error<br/>stage: normalization"]
    NORM_OK -->|Yes| GEOCODE["GEOCODE: Get<br/>coordinates"]
    
    GEOCODE --> GEO_OK{"Geocode<br/>Success?"}
    GEO_OK -->|No| GEO_MATCH{"No Match<br/>or Error?"}
    GEO_MATCH -->|No Match| ERR_NOMATCH["Create geocoding_no_match<br/>stage: geocoding"]
    GEO_MATCH -->|Error| ERR_GEO["Create geocoding_error<br/>stage: geocoding"]
    GEO_OK -->|Yes| BUILD_SUCCESS["Build success<br/>response"]
    
    ERR_PARSE --> BUILD_ERROR["Build error<br/>response"]
    ERR_STATE --> BUILD_ERROR
    ERR_ZIP --> BUILD_ERROR
    ERR_MISSING --> BUILD_ERROR
    ERR_NORM --> BUILD_ERROR
    ERR_NOMATCH --> BUILD_ERROR
    ERR_GEO --> BUILD_ERROR
    
    BUILD_SUCCESS --> RESPOND["Return 200 OK<br/>with JSON"]
    BUILD_ERROR --> RESPOND_ERR["Return 200 OK<br/>with error details"]
    
    ERR_400 --> FINISH((End))
    RESPOND --> FINISH
    RESPOND_ERR --> FINISH
```

#### Single Address Processing Steps

| Step | Input | Processing | Output | Error Type |
|------|-------|------------|--------|------------|
| 1. Receive | HTTP POST with JSON | Request validation | Validated payload | 400 Bad Request |
| 2. Parse | Address string | Component extraction | `{street, city, state, zip}` | `parse_error` |
| 3. Validate State | State component | U.S. abbreviation check | Valid/Invalid | `invalid_state` |
| 4. Validate ZIP | ZIP component | Regex: `^\d{5}(-\d{4})?$` | Valid/Invalid | `invalid_zip` |
| 5. Validate Complete | All components | Non-empty check | Valid/Invalid | `missing_component` |
| 6. Normalize | Valid components | Case/whitespace/ZIP | Normalized object | `normalization_error` |
| 7. Geocode | Normalized address | Provider API call | Coordinates | `geocoding_error`/`geocoding_no_match` |
| 8. Respond | Result or error | JSON formatting | HTTP response | — |

### 4.2.2 Batch Address Processing Workflow (F-003)

The batch API enables processing multiple addresses in a single request, supporting high-volume data processing scenarios with fault-tolerant individual address handling.

```mermaid
flowchart TB
    START((Start)) --> RECEIVE["Receive HTTP POST<br/>/api/addresses"]
    
    RECEIVE --> VALIDATE_REQ{"Request<br/>Valid?"}
    VALIDATE_REQ -->|No| ERR_400["Return 400<br/>Bad Request"]
    VALIDATE_REQ -->|Yes| CHECK_SIZE{"Batch Size<br/>≤ 1000?"}
    
    CHECK_SIZE -->|No| ERR_413["Return 413<br/>Payload Too Large"]
    CHECK_SIZE -->|Yes| EXTRACT["Extract address<br/>array from JSON"]
    
    EXTRACT --> INIT["Initialize results array<br/>errors array<br/>success_count = 0"]
    
    INIT --> LOOP{"More<br/>Addresses?"}
    LOOP -->|No| AGGREGATE["Aggregate results<br/>and statistics"]
    LOOP -->|Yes| GET_NEXT["Get next address<br/>with row_index"]
    
    GET_NEXT --> PROCESS["Process through<br/>full pipeline"]
    
    PROCESS --> PROC_OK{"Processing<br/>Success?"}
    PROC_OK -->|Yes| ADD_SUCCESS["Add to results<br/>success_count++"]
    PROC_OK -->|No| ADD_ERROR["Add to errors<br/>with row_index"]
    
    ADD_SUCCESS --> LOOP
    ADD_ERROR --> LOOP
    
    AGGREGATE --> BUILD_RESPONSE["Build batch response<br/>with statistics"]
    
    BUILD_RESPONSE --> RESPOND["Return 200 OK<br/>with JSON"]
    
    ERR_400 --> FINISH((End))
    ERR_413 --> FINISH
    RESPOND --> FINISH
```

#### Batch Processing Characteristics

| Characteristic | Value | Description |
|----------------|-------|-------------|
| Maximum Batch Size | 1000 addresses | Configurable limit per request |
| Processing Mode | Sequential | Each address processed independently |
| Fault Tolerance | Per-address | Individual failures don't halt batch |
| Response Format | Aggregated | Results + errors + statistics |
| Target Duration | < 30 seconds | For 50-address batch |
| Index Tracking | row_index | 0-based index for error correlation |

### 4.2.3 CSV File Upload Workflow (F-001)

The CSV upload workflow handles file-based batch processing with RFC-4180 compliant parsing for embedded delimiters.

```mermaid
flowchart TB
    START((Start)) --> RECEIVE["Receive HTTP POST<br/>/api/upload<br/>multipart/form-data"]
    
    RECEIVE --> CHECK_FILE{"File<br/>Present?"}
    CHECK_FILE -->|No| ERR_400["Return 400<br/>No file uploaded"]
    CHECK_FILE -->|Yes| CHECK_TYPE{"File Type<br/>CSV?"}
    
    CHECK_TYPE -->|No| ERR_415["Return 415<br/>Unsupported Media Type"]
    CHECK_TYPE -->|Yes| SAVE_TEMP["Save to temporary<br/>file location"]
    
    SAVE_TEMP --> PARSE_CSV["Parse CSV<br/>RFC-4180 compliant"]
    
    PARSE_CSV --> HEADER_OK{"Header<br/>'address'?"}
    HEADER_OK -->|No| ERR_HEADER["Return 400<br/>Invalid header format"]
    HEADER_OK -->|Yes| EXTRACT_ROWS["Extract address<br/>rows"]
    
    EXTRACT_ROWS --> CHECK_EMPTY{"Rows<br/>Found?"}
    CHECK_EMPTY -->|No| ERR_EMPTY["Return 400<br/>No data rows"]
    CHECK_EMPTY -->|Yes| CHECK_LIMIT{"Row Count<br/>≤ 1000?"}
    
    CHECK_LIMIT -->|No| ERR_LIMIT["Return 413<br/>File too large"]
    CHECK_LIMIT -->|Yes| INIT["Initialize processing<br/>arrays and counters"]
    
    INIT --> PROCESS_BATCH["Process as batch<br/>(delegate to F-003)"]
    
    PROCESS_BATCH --> CLEANUP["Delete temporary<br/>file"]
    
    CLEANUP --> BUILD_RESPONSE["Build response<br/>with file statistics"]
    
    BUILD_RESPONSE --> RESPOND["Return 200 OK<br/>with JSON"]
    
    ERR_400 --> FINISH((End))
    ERR_415 --> FINISH
    ERR_HEADER --> CLEANUP_ERR["Delete temp file"]
    ERR_EMPTY --> CLEANUP_ERR
    ERR_LIMIT --> CLEANUP_ERR
    CLEANUP_ERR --> FINISH
    RESPOND --> FINISH
```

#### CSV Processing Requirements

| Requirement | Specification | Example |
|-------------|---------------|---------|
| File Format | RFC-4180 compliant CSV | Standard CSV with proper quoting |
| Header | Single column: `address` | `address` (case-sensitive) |
| Delimiter Handling | Embedded commas in quotes | `"123 Main St, City, ST 12345"` |
| Encoding | UTF-8 | Unicode character support |
| Maximum Size | 1000 rows | Configurable limit |
| Temporary Storage | Server filesystem | Deleted after processing |

## 4.3 INTEGRATION WORKFLOWS

### 4.3.1 Geocoding Provider Integration Flow (F-007)

The geocoding integration implements a pluggable provider pattern with configurable fallback strategy for reliability.

```mermaid
flowchart TB
    START((Start)) --> RECEIVE["Receive normalized<br/>address"]
    
    RECEIVE --> GET_PROVIDER["Get configured<br/>GEOCODING_PROVIDER"]
    
    GET_PROVIDER --> PROVIDER_TYPE{"Provider<br/>Type?"}
    
    PROVIDER_TYPE -->|census| TRY_CENSUS["Call US Census<br/>Geocoder API"]
    PROVIDER_TYPE -->|nominatim| TRY_NOM["Call Nominatim<br/>API"]
    PROVIDER_TYPE -->|google| TRY_GOOGLE["Call Google Maps<br/>API"]
    PROVIDER_TYPE -->|smartystreets| TRY_SMARTY["Call SmartyStreets<br/>API"]
    PROVIDER_TYPE -->|fallback| FALLBACK_START["Start fallback<br/>sequence"]
    
    subgraph FallbackSequence["Fallback Provider Sequence"]
        FALLBACK_START --> CENSUS_FIRST["1. Try US Census<br/>(Free)"]
        CENSUS_FIRST --> C_OK{"Success?"}
        C_OK -->|No| NOM_SECOND["2. Try Nominatim<br/>(Free)"]
        C_OK -->|Yes| RETURN_C["Return Census<br/>result"]
        NOM_SECOND --> N_OK{"Success?"}
        N_OK -->|No| GOOGLE_THIRD["3. Try Google<br/>(Commercial)"]
        N_OK -->|Yes| RETURN_N["Return Nominatim<br/>result"]
        GOOGLE_THIRD --> G_OK{"Success?"}
        G_OK -->|No| ALL_FAILED["All providers<br/>failed"]
        G_OK -->|Yes| RETURN_G["Return Google<br/>result"]
    end
    
    TRY_CENSUS --> CENSUS_OK{"Success?"}
    TRY_NOM --> NOM_OK{"Success?"}
    TRY_GOOGLE --> GOOGLE_OK{"Success?"}
    TRY_SMARTY --> SMARTY_OK{"Success?"}
    
    CENSUS_OK -->|Yes| BUILD_RESULT["Build geocoding<br/>result"]
    CENSUS_OK -->|No| ERR_GEO["Return<br/>geocoding_error"]
    
    NOM_OK -->|Yes| BUILD_RESULT
    NOM_OK -->|No| ERR_GEO
    
    GOOGLE_OK -->|Yes| BUILD_RESULT
    GOOGLE_OK -->|No| ERR_GEO
    
    SMARTY_OK -->|Yes| BUILD_RESULT
    SMARTY_OK -->|No| ERR_GEO
    
    RETURN_C --> BUILD_RESULT
    RETURN_N --> BUILD_RESULT
    RETURN_G --> BUILD_RESULT
    ALL_FAILED --> ERR_GEO
    
    BUILD_RESULT --> FINISH((End))
    ERR_GEO --> FINISH
```

### 4.3.2 Geocoding Provider Sequence Diagram

```mermaid
sequenceDiagram
    participant Client
    participant Flask as Flask App
    participant Geocoder as geocoder.py
    participant Provider as Provider API
    
    Client->>Flask: POST /api/address
    Flask->>Flask: Parse & Validate & Normalize
    Flask->>Geocoder: geocode(normalized_address)
    
    Geocoder->>Geocoder: Get provider config
    
    alt Single Provider Mode
        Geocoder->>Provider: HTTP GET with address
        Provider-->>Geocoder: Coordinates or Error
    else Fallback Mode
        Geocoder->>Provider: Try Census API
        alt Census Success
            Provider-->>Geocoder: Coordinates
        else Census Fails
            Provider-->>Geocoder: Error
            Geocoder->>Provider: Try Nominatim API
            alt Nominatim Success
                Provider-->>Geocoder: Coordinates
            else Nominatim Fails
                Provider-->>Geocoder: Error
                Geocoder->>Provider: Try Google API
                Provider-->>Geocoder: Coordinates or Final Error
            end
        end
    end
    
    Geocoder-->>Flask: GeocodeResult or Error
    Flask-->>Client: JSON Response
```

### 4.3.3 Provider Configuration Matrix

| Provider | Environment Variable | Rate Limit | Timeout | Retry |
|----------|---------------------|------------|---------|-------|
| US Census | N/A (no key required) | Moderate | 10s | 1 |
| Nominatim | User-Agent required | 1 req/sec | 10s | 1 |
| Google Maps | `GOOGLE_MAPS_API_KEY` | High | 5s | 2 |
| SmartyStreets | `SMARTYSTREETS_AUTH_ID`, `SMARTYSTREETS_AUTH_TOKEN` | High | 5s | 2 |

## 4.4 DATA FLOW ARCHITECTURE

### 4.4.1 Address Data Transformation Pipeline

```mermaid
flowchart LR
    subgraph Input["Input Stage"]
        RAW["Raw Input<br/>'3505 Wittmer Rd, MANSFIELD, OH, 44903-9722'"]
    end
    
    subgraph Parse["Parse Stage (F-004)"]
        PARSED["Parsed Object<br/>{street: '3505 Wittmer Rd',<br/>city: 'MANSFIELD',<br/>state: 'OH',<br/>zip: '44903-9722'}"]
    end
    
    subgraph Validate["Validate Stage (F-005)"]
        VALID["Validated Object<br/>{...parsed,<br/>valid: true,<br/>errors: []}"]
    end
    
    subgraph Normalize["Normalize Stage (F-006)"]
        NORM["Normalized Object<br/>{street_norm: '3505 Wittmer Rd',<br/>city_norm: 'Mansfield',<br/>state_norm: 'OH',<br/>zip5: '44903',<br/>zip4: '9722'}"]
    end
    
    subgraph Geocode["Geocode Stage (F-007)"]
        GEO["Geocoded Object<br/>{...normalized,<br/>latitude: 40.7589,<br/>longitude: -82.5456,<br/>provider: 'census',<br/>confidence: 0.95}"]
    end
    
    RAW --> PARSED
    PARSED --> VALID
    VALID --> NORM
    NORM --> GEO
```

### 4.4.2 Data Persistence Points

The service operates in a stateless manner (C-001, C-002) with the following temporary data handling:

```mermaid
flowchart TB
    subgraph Memory["In-Memory (Request Scope)"]
        REQ["Request Payload"]
        PROC["Processing State"]
        RESP["Response Buffer"]
    end
    
    subgraph Temporary["Temporary Storage"]
        CSV_TEMP["CSV Upload File<br/>/tmp/upload_*.csv"]
    end
    
    subgraph External["External (Not Persisted)"]
        GEO_CACHE["Provider Responses<br/>(Not Cached)"]
    end
    
    REQ --> PROC
    PROC --> RESP
    CSV_TEMP -->|"Read & Delete"| PROC
    GEO_CACHE -->|"No caching (C-002)"| PROC
```

| Data Element | Storage Type | Lifetime | Persistence |
|--------------|--------------|----------|-------------|
| Request payload | Memory | Request duration | None |
| Parsed components | Memory | Request duration | None |
| Validation results | Memory | Request duration | None |
| Normalized data | Memory | Request duration | None |
| Geocoding results | Memory | Request duration | None (no cache) |
| Uploaded CSV files | Filesystem (temp) | Until processed | Deleted after use |
| Error details | Memory | Request duration | None |

## 4.5 VALIDATION AND BUSINESS RULES WORKFLOW

### 4.5.1 Address Validation Decision Flow (F-005)

```mermaid
flowchart TB
    START((Start)) --> RECEIVE["Receive parsed<br/>address components"]
    
    RECEIVE --> CHECK_STREET{"Street<br/>non-empty?"}
    CHECK_STREET -->|No| ERR_STREET["Error: missing_component<br/>field: street"]
    CHECK_STREET -->|Yes| CHECK_CITY{"City<br/>non-empty?"}
    
    CHECK_CITY -->|No| ERR_CITY["Error: missing_component<br/>field: city"]
    CHECK_CITY -->|Yes| CHECK_STATE_PRESENT{"State<br/>non-empty?"}
    
    CHECK_STATE_PRESENT -->|No| ERR_STATE_MISS["Error: missing_component<br/>field: state"]
    CHECK_STATE_PRESENT -->|Yes| CHECK_STATE_VALID{"State in<br/>US_STATES?"}
    
    CHECK_STATE_VALID -->|No| ERR_STATE_INV["Error: invalid_state<br/>value: {state}"]
    CHECK_STATE_VALID -->|Yes| CHECK_ZIP_PRESENT{"ZIP<br/>non-empty?"}
    
    CHECK_ZIP_PRESENT -->|No| ERR_ZIP_MISS["Error: missing_component<br/>field: zip"]
    CHECK_ZIP_PRESENT -->|Yes| CHECK_ZIP_FORMAT{"ZIP matches<br/>^\d{5}(-\d{4})?$"}
    
    CHECK_ZIP_FORMAT -->|No| ERR_ZIP_INV["Error: invalid_zip<br/>value: {zip}"]
    CHECK_ZIP_FORMAT -->|Yes| VALID_SUCCESS["Validation<br/>SUCCESS"]
    
    ERR_STREET --> COLLECT["Collect all errors"]
    ERR_CITY --> COLLECT
    ERR_STATE_MISS --> COLLECT
    ERR_STATE_INV --> COLLECT
    ERR_ZIP_MISS --> COLLECT
    ERR_ZIP_INV --> COLLECT
    
    COLLECT --> VALID_FAIL["Validation<br/>FAILED"]
    
    VALID_SUCCESS --> FINISH((End))
    VALID_FAIL --> FINISH
```

### 4.5.2 Validation Rules Matrix

| Rule ID | Field | Rule Type | Pattern/Criteria | Error Type | Example |
|---------|-------|-----------|------------------|------------|---------|
| VR-001 | street | Presence | Length > 0 after trim | `missing_component` | Empty string fails |
| VR-002 | city | Presence | Length > 0 after trim | `missing_component` | Empty string fails |
| VR-003 | state | Presence | Length > 0 after trim | `missing_component` | Empty string fails |
| VR-004 | state | Format | Valid U.S. 2-letter code | `invalid_state` | "XX" fails |
| VR-005 | zip | Presence | Length > 0 after trim | `missing_component` | Empty string fails |
| VR-006 | zip | Format | `^\d{5}(-\d{4})?$` | `invalid_zip` | "1234" fails |

### 4.5.3 Normalization Transformation Flow (F-006)

```mermaid
flowchart TB
    START((Start)) --> RECEIVE["Receive validated<br/>components"]
    
    RECEIVE --> NORM_STREET["Normalize Street:<br/>- Trim whitespace<br/>- Collapse spaces<br/>- Title case"]
    
    NORM_STREET --> NORM_CITY["Normalize City:<br/>- Trim whitespace<br/>- Title case"]
    
    NORM_CITY --> NORM_STATE["Normalize State:<br/>- Trim whitespace<br/>- Uppercase"]
    
    NORM_STATE --> PROCESS_ZIP["Process ZIP"]
    
    PROCESS_ZIP --> ZIP_TYPE{"ZIP+4<br/>format?"}
    
    ZIP_TYPE -->|Yes| SPLIT_ZIP["Split ZIP:<br/>zip5 = first 5<br/>zip4 = last 4"]
    ZIP_TYPE -->|No| ZIP5_ONLY["zip5 = ZIP<br/>zip4 = null"]
    
    SPLIT_ZIP --> BUILD_OUTPUT["Build normalized<br/>output object"]
    ZIP5_ONLY --> BUILD_OUTPUT
    
    BUILD_OUTPUT --> FINISH((End))
```

### 4.5.4 Normalization Operations

| Operation | Input | Transformation | Output |
|-----------|-------|----------------|--------|
| Street Normalization | `"  3505 WITTMER  RD  "` | Trim, collapse spaces, title case | `"3505 Wittmer Rd"` |
| City Normalization | `"MANSFIELD"` | Trim, title case | `"Mansfield"` |
| State Normalization | `" oh "` | Trim, uppercase | `"OH"` |
| ZIP Split (ZIP+4) | `"44903-9722"` | Split on hyphen | `zip5: "44903", zip4: "9722"` |
| ZIP Pass-through | `"44903"` | Direct assignment | `zip5: "44903", zip4: null` |

## 4.6 ERROR HANDLING WORKFLOWS

### 4.6.1 Error Classification and Routing

```mermaid
flowchart TB
    subgraph ErrorSources["Error Sources"]
        E_PARSE["Parse Error<br/>parser.py"]
        E_VALID["Validation Error<br/>validator.py"]
        E_NORM["Normalization Error<br/>normalizer.py"]
        E_GEO["Geocoding Error<br/>geocoder.py"]
    end
    
    subgraph ErrorHandler["Error Handler (F-008)<br/>error_handler.py"]
        CLASSIFY["Classify Error<br/>by type and stage"]
        ENRICH["Enrich with context<br/>row_index, raw_value"]
        FORMAT["Format error<br/>object"]
    end
    
    subgraph ErrorTypes["Error Type Classification"]
        T_PARSE["parse_error"]
        T_STATE["invalid_state"]
        T_ZIP["invalid_zip"]
        T_MISSING["missing_component"]
        T_NORM["normalization_error"]
        T_GEO["geocoding_error"]
        T_NOMATCH["geocoding_no_match"]
    end
    
    E_PARSE --> CLASSIFY
    E_VALID --> CLASSIFY
    E_NORM --> CLASSIFY
    E_GEO --> CLASSIFY
    
    CLASSIFY --> T_PARSE
    CLASSIFY --> T_STATE
    CLASSIFY --> T_ZIP
    CLASSIFY --> T_MISSING
    CLASSIFY --> T_NORM
    CLASSIFY --> T_GEO
    CLASSIFY --> T_NOMATCH
    
    T_PARSE --> ENRICH
    T_STATE --> ENRICH
    T_ZIP --> ENRICH
    T_MISSING --> ENRICH
    T_NORM --> ENRICH
    T_GEO --> ENRICH
    T_NOMATCH --> ENRICH
    
    ENRICH --> FORMAT
```

### 4.6.2 Error Recovery and Continuation Flow

```mermaid
flowchart TB
    START((Start)) --> PROCESSING["Processing<br/>Address"]
    
    PROCESSING --> ERROR_OCCUR{"Error<br/>Occurred?"}
    
    ERROR_OCCUR -->|No| SUCCESS["Continue to<br/>next stage"]
    ERROR_OCCUR -->|Yes| CHECK_MODE{"Processing<br/>Mode?"}
    
    CHECK_MODE -->|Single Address| CREATE_ERROR["Create error<br/>response"]
    CHECK_MODE -->|Batch| CAPTURE_ERROR["Capture error<br/>with row_index"]
    
    CREATE_ERROR --> RETURN_ERROR["Return error<br/>to client"]
    
    CAPTURE_ERROR --> ADD_TO_ERRORS["Add to errors<br/>array"]
    ADD_TO_ERRORS --> CONTINUE_BATCH["Continue with<br/>next address"]
    
    SUCCESS --> FINISH((Continue))
    RETURN_ERROR --> FINISH_ERR((End Request))
    CONTINUE_BATCH --> FINISH
```

### 4.6.3 Error Response Schema

| Field | Type | Single Mode | Batch Mode | Description |
|-------|------|-------------|------------|-------------|
| `row_index` | integer | `null` | 0-based index | Position in batch |
| `raw_value` | string | Original input | Original input | Unmodified input value |
| `error_type` | string | Error code | Error code | Classification code |
| `message` | string | Human readable | Human readable | Actionable description |
| `stage` | string | Pipeline stage | Pipeline stage | Where error occurred |

### 4.6.4 Geocoding Error Handling with Retry

```mermaid
flowchart TB
    START((Start)) --> CALL_API["Call geocoding<br/>provider API"]
    
    CALL_API --> CHECK_RESPONSE{"Response<br/>Status?"}
    
    CHECK_RESPONSE -->|Success 200| PARSE_RESULT["Parse geocoding<br/>result"]
    CHECK_RESPONSE -->|Rate Limited 429| RETRY_WAIT["Wait and<br/>retry"]
    CHECK_RESPONSE -->|Server Error 5xx| CHECK_RETRY{"Retry<br/>count < max?"}
    CHECK_RESPONSE -->|Client Error 4xx| CLIENT_ERROR["Return<br/>geocoding_error"]
    CHECK_RESPONSE -->|Timeout| CHECK_RETRY
    
    PARSE_RESULT --> HAS_MATCH{"Match<br/>Found?"}
    HAS_MATCH -->|Yes| RETURN_SUCCESS["Return<br/>coordinates"]
    HAS_MATCH -->|No| RETURN_NOMATCH["Return<br/>geocoding_no_match"]
    
    CHECK_RETRY -->|Yes| BACKOFF["Exponential<br/>backoff"]
    CHECK_RETRY -->|No| PROVIDER_FAILED["Provider<br/>failed"]
    
    RETRY_WAIT --> CALL_API
    BACKOFF --> CALL_API
    
    PROVIDER_FAILED --> CHECK_FALLBACK{"Fallback<br/>enabled?"}
    CHECK_FALLBACK -->|Yes| TRY_NEXT["Try next<br/>provider"]
    CHECK_FALLBACK -->|No| RETURN_ERROR["Return<br/>geocoding_error"]
    
    TRY_NEXT --> CALL_API
    
    RETURN_SUCCESS --> FINISH((End))
    RETURN_NOMATCH --> FINISH
    CLIENT_ERROR --> FINISH
    RETURN_ERROR --> FINISH
```

## 4.7 STATE TRANSITION DIAGRAMS

### 4.7.1 Address Processing State Machine

```mermaid
stateDiagram-v2
    [*] --> Received: Request arrives
    
    Received --> Parsing: Valid request
    Received --> Rejected: Invalid request
    
    Parsing --> Parsed: Success
    Parsing --> ParseFailed: parse_error
    
    Parsed --> Validating: Components extracted
    
    Validating --> Validated: All rules pass
    Validating --> ValidationFailed: Rule violation
    
    Validated --> Normalizing: Valid components
    
    Normalizing --> Normalized: Success
    Normalizing --> NormalizationFailed: normalization_error
    
    Normalized --> Geocoding: Ready for coordinates
    
    Geocoding --> Geocoded: Coordinates obtained
    Geocoding --> GeocodingFailed: geocoding_error
    Geocoding --> NoMatch: geocoding_no_match
    
    Geocoded --> Completed: Success response
    
    ParseFailed --> ErrorResponse: Error details
    ValidationFailed --> ErrorResponse: Error details
    NormalizationFailed --> ErrorResponse: Error details
    GeocodingFailed --> ErrorResponse: Error details
    NoMatch --> ErrorResponse: Error details
    
    Completed --> [*]
    ErrorResponse --> [*]
    Rejected --> [*]
```

### 4.7.2 State Descriptions

| State | Description | Entry Condition | Exit Transitions |
|-------|-------------|-----------------|------------------|
| Received | Request received by API | HTTP POST to endpoint | Parsing, Rejected |
| Parsing | Extracting address components | Valid request format | Parsed, ParseFailed |
| Parsed | Components successfully extracted | Parser success | Validating |
| Validating | Checking validation rules | Parsing complete | Validated, ValidationFailed |
| Validated | All validation rules passed | All rules pass | Normalizing |
| Normalizing | Standardizing data format | Validation success | Normalized, NormalizationFailed |
| Normalized | Data standardized | Normalization success | Geocoding |
| Geocoding | Obtaining coordinates | Normalization complete | Geocoded, GeocodingFailed, NoMatch |
| Geocoded | Coordinates obtained | Provider returns match | Completed |
| Completed | Success response ready | Geocoding success | [Terminal] |
| ErrorResponse | Error response ready | Any failure state | [Terminal] |
| Rejected | Request rejected | Invalid request | [Terminal] |

### 4.7.3 Batch Processing State Machine

```mermaid
stateDiagram-v2
    [*] --> BatchReceived: Batch request arrives
    
    BatchReceived --> SizeValidation: Valid request
    BatchReceived --> BatchRejected: Invalid request
    
    SizeValidation --> BatchInitialized: Size ≤ 1000
    SizeValidation --> BatchRejected: Size > 1000
    
    BatchInitialized --> ProcessingItem: Start iteration
    
    ProcessingItem --> ItemSuccess: Address processed
    ProcessingItem --> ItemFailed: Processing error
    
    ItemSuccess --> CheckMore: Add to results
    ItemFailed --> CheckMore: Add to errors
    
    CheckMore --> ProcessingItem: More items
    CheckMore --> Aggregating: No more items
    
    Aggregating --> BatchCompleted: Statistics computed
    
    BatchCompleted --> [*]
    BatchRejected --> [*]
```

## 4.8 CI/CD PIPELINE WORKFLOW

### 4.8.1 Continuous Integration Pipeline

```mermaid
flowchart TB
    subgraph Trigger["Pipeline Triggers"]
        PUSH["Push to<br/>any branch"]
        PR["Pull Request<br/>to main"]
    end
    
    subgraph QualityStage["Quality Gates"]
        LINT["Lint Check<br/>Black, Flake8, isort"]
        TYPE["Type Check<br/>MyPy"]
        TEST["Unit Tests<br/>pytest"]
    end
    
    subgraph BuildStage["Build Stage"]
        DOCKER_BUILD["Docker Build<br/>Build image"]
        DOCKER_TAG["Tag Image<br/>version + commit"]
    end
    
    subgraph DeployStage["Deploy Stage"]
        APPROVAL{"Manual<br/>Approval?"}
        DEPLOY_STAGING["Deploy to<br/>Staging"]
        SMOKE_TEST["Smoke Tests<br/>Health check"]
        DEPLOY_PROD["Deploy to<br/>Production"]
    end
    
    PUSH --> LINT
    PR --> LINT
    
    LINT --> LINT_OK{"Pass?"}
    LINT_OK -->|No| FAIL_LINT["Pipeline<br/>Failed"]
    LINT_OK -->|Yes| TYPE
    
    TYPE --> TYPE_OK{"Pass?"}
    TYPE_OK -->|No| FAIL_TYPE["Pipeline<br/>Failed"]
    TYPE_OK -->|Yes| TEST
    
    TEST --> TEST_OK{"Pass?<br/>Coverage ≥ 90%"}
    TEST_OK -->|No| FAIL_TEST["Pipeline<br/>Failed"]
    TEST_OK -->|Yes| DOCKER_BUILD
    
    DOCKER_BUILD --> DOCKER_TAG
    
    DOCKER_TAG --> IS_MAIN{"Branch =<br/>main?"}
    IS_MAIN -->|No| PIPELINE_END["Pipeline<br/>Complete"]
    IS_MAIN -->|Yes| APPROVAL
    
    APPROVAL -->|Approved| DEPLOY_STAGING
    APPROVAL -->|Rejected| PIPELINE_END
    
    DEPLOY_STAGING --> SMOKE_TEST
    
    SMOKE_TEST --> SMOKE_OK{"Pass?"}
    SMOKE_OK -->|No| ROLLBACK["Rollback<br/>Staging"]
    SMOKE_OK -->|Yes| DEPLOY_PROD
    
    DEPLOY_PROD --> PIPELINE_END
    
    FAIL_LINT --> PIPELINE_FAIL["Pipeline<br/>Failed"]
    FAIL_TYPE --> PIPELINE_FAIL
    FAIL_TEST --> PIPELINE_FAIL
    ROLLBACK --> PIPELINE_FAIL
```

### 4.8.2 CI/CD Stage Details

| Stage | Tool | Trigger | Success Criteria | Duration |
|-------|------|---------|------------------|----------|
| Lint Check | Black, Flake8, isort | All pushes, PRs | Zero violations | < 1 min |
| Type Check | MyPy | All pushes, PRs | Zero type errors | < 2 min |
| Unit Tests | pytest | All pushes, PRs | 100% pass, ≥90% coverage | < 5 min |
| Docker Build | Docker | All pushes, PRs | Image builds successfully | < 3 min |
| Deploy Staging | Docker, AWS | Merge to main | Container starts, health OK | < 5 min |
| Smoke Tests | pytest (integration) | After staging deploy | All endpoints respond | < 2 min |
| Deploy Production | Docker, AWS | Manual approval | Container starts, health OK | < 5 min |

### 4.8.3 Deployment Architecture Flow

```mermaid
flowchart LR
    subgraph Source["Source Control"]
        GIT["GitHub<br/>Repository"]
    end
    
    subgraph CI["CI/CD Platform"]
        GHA["GitHub<br/>Actions"]
    end
    
    subgraph Registry["Container Registry"]
        ECR["Docker<br/>Registry"]
    end
    
    subgraph Staging["Staging Environment"]
        S_NGINX["Nginx<br/>Proxy"]
        S_DOCKER["Docker<br/>Container"]
        S_GUNICORN["Gunicorn<br/>+ Flask"]
    end
    
    subgraph Production["Production Environment"]
        P_NGINX["Nginx<br/>Proxy"]
        P_DOCKER["Docker<br/>Container"]
        P_GUNICORN["Gunicorn<br/>+ Flask"]
    end
    
    GIT -->|"Push/PR"| GHA
    GHA -->|"Build & Push"| ECR
    ECR -->|"Pull (Staging)"| S_DOCKER
    ECR -->|"Pull (Prod)"| P_DOCKER
    
    S_NGINX --> S_DOCKER
    S_DOCKER --> S_GUNICORN
    
    P_NGINX --> P_DOCKER
    P_DOCKER --> P_GUNICORN
```

## 4.9 PERFORMANCE AND TIMING CONSIDERATIONS

### 4.9.1 Processing Time Budget

```mermaid
gantt
    title Single Address Request Time Budget (500ms target)
    dateFormat X
    axisFormat %L ms
    
    section Request
    Reception & Validation    :0, 10
    
    section Pipeline
    Parsing                   :10, 60
    Validation               :60, 80
    Normalization            :80, 90
    
    section External
    Geocoding API Call       :90, 490
    
    section Response
    Response Formation       :490, 500
```

### 4.9.2 Performance Metrics by Stage

| Stage | Target Duration | Bottleneck Factor | Optimization Strategy |
|-------|-----------------|-------------------|----------------------|
| Request Reception | < 10ms | Network latency | Keep-alive connections |
| Parsing | < 50ms | String processing | Compiled regex patterns |
| Validation | < 20ms | Rule evaluation | Pre-loaded state list |
| Normalization | < 10ms | String transformations | In-place mutations |
| Geocoding | < 400ms | External API | Provider selection, timeouts |
| Response Formation | < 10ms | JSON serialization | Response caching structure |

### 4.9.3 Batch Processing Timeline

| Batch Size | Target Duration | Per-Address Budget | Parallelization |
|------------|-----------------|-------------------|-----------------|
| 1 address | < 500ms | 500ms | N/A |
| 10 addresses | < 6s | 600ms | Sequential |
| 50 addresses | < 30s | 600ms | Sequential |
| 100 addresses | < 60s | 600ms | Sequential |
| 1000 addresses | < 10 min | 600ms | Sequential |

## 4.10 SECURITY AND AUTHORIZATION CHECKPOINTS

### 4.10.1 Request Processing Security Flow

```mermaid
flowchart TB
    START((Request<br/>Arrives)) --> TLS{"TLS/HTTPS<br/>Enabled?"}
    
    TLS -->|Production| NGINX["Nginx terminates<br/>TLS connection"]
    TLS -->|Development| DIRECT["Direct HTTP<br/>(localhost only)"]
    
    NGINX --> VALIDATE_CONTENT["Validate<br/>Content-Type"]
    DIRECT --> VALIDATE_CONTENT
    
    VALIDATE_CONTENT --> CHECK_SIZE{"Payload<br/>Size OK?"}
    CHECK_SIZE -->|No| ERR_413["413 Payload<br/>Too Large"]
    CHECK_SIZE -->|Yes| SANITIZE["Sanitize<br/>Input Data"]
    
    SANITIZE --> CHECK_INJECTION{"SQL/Script<br/>Injection?"}
    CHECK_INJECTION -->|Detected| ERR_400["400 Bad<br/>Request"]
    CHECK_INJECTION -->|Clean| PROCESS["Process<br/>Request"]
    
    PROCESS --> CHECK_FILE{"File<br/>Upload?"}
    CHECK_FILE -->|Yes| VALIDATE_FILE["Validate file<br/>type (CSV only)"]
    CHECK_FILE -->|No| CONTINUE["Continue<br/>Processing"]
    
    VALIDATE_FILE --> FILE_OK{"File Type<br/>Valid?"}
    FILE_OK -->|No| ERR_415["415 Unsupported<br/>Media Type"]
    FILE_OK -->|Yes| CONTINUE
    
    CONTINUE --> FINISH((Continue<br/>Pipeline))
    
    ERR_413 --> END((End))
    ERR_400 --> END
    ERR_415 --> END
```

### 4.10.2 Security Checkpoint Matrix

| Checkpoint | Location | Check Type | Failure Response |
|------------|----------|------------|------------------|
| TLS Termination | Nginx | Transport security | Connection refused |
| Content-Type | routes.py | Header validation | 415 Unsupported Media Type |
| Payload Size | routes.py | Size limit | 413 Payload Too Large |
| Input Sanitization | schemas.py | Injection prevention | 400 Bad Request |
| File Type | csv_handler.py | MIME type validation | 415 Unsupported Media Type |
| API Key Security | Environment | Credential management | N/A (server-side) |

**Note:** Per constraint C-001, no client authentication is required for API access. Security focuses on input validation and transport security.

## 4.11 REFERENCES

#### Technical Specification Sections Referenced

- `1.2 System Overview` - High-level architecture diagrams and component descriptions
- `2.1 Feature Catalog` - Feature definitions F-001 through F-008 with detailed specifications
- `2.3 Feature Relationships` - Feature dependency map and integration points
- `2.4 Implementation Considerations` - Performance requirements and technical constraints
- `2.6 Assumptions and Constraints` - System assumptions (A-001 to A-005) and constraints (C-001 to C-005)
- `3.4 Third-Party Services` - Geocoding provider specifications and fallback strategy
- `3.6 Development & Deployment` - CI/CD pipeline, Docker configuration, and project structure

#### Source Files Referenced

- `geoaddress-50-csv.csv` - Sample data file demonstrating expected input formats and data quality challenges

#### Application Structure Referenced

- `app/api/routes.py` - API endpoint definitions (F-002, F-003)
- `app/api/schemas.py` - Request/response schema validation
- `app/services/parser.py` - Address parsing logic (F-004)
- `app/services/validator.py` - Validation rules implementation (F-005)
- `app/services/normalizer.py` - Data normalization operations (F-006)
- `app/services/geocoder.py` - Geocoding provider integration (F-007)
- `app/utils/csv_handler.py` - CSV file processing (F-001)
- `app/utils/error_handler.py` - Error reporting (F-008)

# 5. System Architecture

## 5.1 HIGH-LEVEL ARCHITECTURE

### 5.1.1 System Overview

#### Architecture Style and Rationale

The Address Geocoding Service adopts a **Stateless Microservice Architecture** with a **Sequential Pipeline Processing Pattern**. This architectural style was selected to meet the service's core requirements of processing address data through discrete transformation stages while maintaining horizontal scalability and operational simplicity.

**Architecture Style:** Stateless Microservice with Pipeline Processing

The system operates as an independent, single-purpose microservice that transforms raw address strings into structured, geocoded address data. The stateless design (Constraint C-001) ensures that each request is processed independently without dependency on prior request state, enabling:

- **Horizontal Scalability**: Multiple service instances can handle requests without coordination
- **Operational Simplicity**: No session affinity or state synchronization requirements
- **Fault Isolation**: Individual request failures do not impact subsequent requests
- **Resource Efficiency**: No persistent memory overhead for session management

**Architectural Principles:**

| Principle | Implementation | Benefit |
|-----------|----------------|---------|
| Single Responsibility | Each service component handles one processing stage | Maintainability, testability |
| Stateless Operation | No session state between requests (C-001) | Horizontal scaling |
| Pipeline Processing | Sequential Parse → Validate → Normalize → Geocode flow | Predictable transformations |
| Pluggable Integration | Provider-agnostic geocoding interface | Vendor flexibility |
| JSON-Only Responses | Standardized RESTful API format (C-003) | Integration simplicity |

**Key Architectural Patterns:**

1. **Layered Architecture**: Clear separation between Input Layer, Processing Layer, and Output Layer
2. **Pipeline Pattern**: Address data flows through sequential transformation stages
3. **Adapter Pattern**: External geocoding providers accessed through a unified interface
4. **Factory Pattern**: Flask application factory for flexible configuration

```mermaid
flowchart TB
    subgraph ClientLayer["Client Layer"]
        WEB["Web Applications"]
        MOB["Mobile Applications"]
        INT["Internal Systems"]
    end
    
    subgraph InfrastructureLayer["Infrastructure Layer"]
        NGINX["Nginx<br/>Reverse Proxy<br/>TLS Termination"]
        DOCKER["Docker Container"]
        GUNICORN["Gunicorn<br/>WSGI Server"]
    end
    
    subgraph ApplicationLayer["Application Layer (Flask)"]
        subgraph InputLayer["Input Layer"]
            ROUTES["Flask Routes<br/>app/api/routes.py"]
            SCHEMAS["Schema Validation<br/>app/api/schemas.py"]
            CSV_HANDLER["CSV Handler<br/>app/utils/csv_handler.py"]
        end
        
        subgraph ProcessingLayer["Processing Layer"]
            PARSER["Address Parser<br/>app/services/parser.py"]
            VALIDATOR["Validator<br/>app/services/validator.py"]
            NORMALIZER["Normalizer<br/>app/services/normalizer.py"]
            GEOCODER["Geocoder<br/>app/services/geocoder.py"]
        end
        
        subgraph CrossCutting["Cross-Cutting"]
            ERROR_HANDLER["Error Handler<br/>app/utils/error_handler.py"]
        end
    end
    
    subgraph ExternalLayer["External Services"]
        CENSUS["US Census<br/>Geocoder"]
        NOMINATIM["Nominatim<br/>(OpenStreetMap)"]
        GOOGLE["Google Maps<br/>API"]
        SMARTY["SmartyStreets<br/>API"]
    end
    
    WEB --> NGINX
    MOB --> NGINX
    INT --> NGINX
    
    NGINX --> DOCKER
    DOCKER --> GUNICORN
    GUNICORN --> ROUTES
    
    ROUTES --> SCHEMAS
    ROUTES --> CSV_HANDLER
    SCHEMAS --> PARSER
    CSV_HANDLER --> PARSER
    
    PARSER --> VALIDATOR
    VALIDATOR --> NORMALIZER
    NORMALIZER --> GEOCODER
    
    PARSER -.-> ERROR_HANDLER
    VALIDATOR -.-> ERROR_HANDLER
    NORMALIZER -.-> ERROR_HANDLER
    GEOCODER -.-> ERROR_HANDLER
    
    GEOCODER --> CENSUS
    GEOCODER --> NOMINATIM
    GEOCODER --> GOOGLE
    GEOCODER --> SMARTY
```

#### System Boundaries and Major Interfaces

**System Boundaries:**

| Boundary Type | Included | Excluded |
|---------------|----------|----------|
| Address Format | Single-line comma-separated (street, city, state, ZIP) | Multi-line formats, international formats |
| Geographic Scope | United States addresses (initial: Ohio) | International addresses |
| Input Formats | CSV files (RFC-4180), JSON API requests | XML, proprietary formats |
| Output Formats | JSON responses | XML output, CSV output |
| Processing Mode | Forward geocoding | Reverse geocoding (C-004) |

**Major Interfaces:**

| Interface | Direction | Protocol | Purpose |
|-----------|-----------|----------|---------|
| REST API Endpoints | Inbound | HTTP/HTTPS | Accept address processing requests |
| Geocoding Provider APIs | Outbound | HTTPS | Convert addresses to coordinates |
| Logging System | Internal | Structured JSON | Record processing events |

### 5.1.2 Core Components Table

| Component Name | Primary Responsibility | Key Dependencies | Integration Points |
|----------------|----------------------|------------------|-------------------|
| Flask Routes | HTTP request handling, endpoint definitions | Flask framework, Schema validation | Client applications via REST API |
| Schema Validation | Request/response validation and sanitization | Flask-native validation | Routes module |
| CSV Handler | RFC-4180 compliant CSV parsing with embedded delimiter support | Python csv module | F-001 upload endpoint |
| Address Parser | Extract address components from single-string format | usaddress library | All processing flows |
| Validator | Verify completeness, format, and U.S. state codes | Python regex | Parser output |
| Normalizer | Standardize casing, whitespace, ZIP format | Python string methods | Validator output |
| Geocoder | Convert addresses to geographic coordinates | geopy library, HTTP client | External provider APIs |
| Error Handler | Structured error reporting with stage tracking | Logging framework | All processing stages |

### 5.1.3 Data Flow Description

#### Primary Data Flows

The Address Geocoding Service implements a linear pipeline architecture where address data flows through discrete transformation stages. Each stage produces a well-defined output that serves as input to the subsequent stage.

**Request Reception Flow:**

Client requests enter the system through Nginx (which provides TLS termination in production), pass through the Docker container to Gunicorn (the WSGI server), and reach the Flask application's route handlers. Schema validation occurs immediately upon request receipt, rejecting malformed payloads before processing begins.

**Processing Pipeline Flow:**

1. **Input Stage**: Raw address data arrives as JSON payload (single/batch endpoints) or CSV file (upload endpoint)
2. **Parse Stage**: The address parser extracts discrete components (street, city, state, ZIP) from comma-separated strings
3. **Validate Stage**: Validation rules verify component presence, state code validity, and ZIP format compliance
4. **Normalize Stage**: Data standardization applies consistent casing, whitespace trimming, and ZIP format normalization
5. **Geocode Stage**: The geocoder service contacts external providers to obtain latitude/longitude coordinates
6. **Output Stage**: Results are formatted as JSON responses with success data or detailed error information

```mermaid
flowchart LR
    subgraph Input["Input Stage"]
        RAW["Raw Address String<br/>'3505 Wittmer Rd, MANSFIELD, OH, 44903-9722'"]
    end
    
    subgraph Parse["Parse Stage (F-004)"]
        PARSED["Parsed Components<br/>{street: '3505 Wittmer Rd',<br/>city: 'MANSFIELD',<br/>state: 'OH',<br/>zip: '44903-9722'}"]
    end
    
    subgraph Validate["Validate Stage (F-005)"]
        VALIDATED["Validated Object<br/>{...parsed,<br/>valid: true,<br/>errors: []}"]
    end
    
    subgraph Normalize["Normalize Stage (F-006)"]
        NORMALIZED["Normalized Object<br/>{street_norm: '3505 Wittmer Rd',<br/>city_norm: 'Mansfield',<br/>state_norm: 'OH',<br/>zip5: '44903',<br/>zip4: '9722'}"]
    end
    
    subgraph Geocode["Geocode Stage (F-007)"]
        GEOCODED["Geocoded Result<br/>{...normalized,<br/>latitude: 40.7589,<br/>longitude: -82.5456,<br/>confidence: 0.95}"]
    end
    
    RAW --> PARSED
    PARSED --> VALIDATED
    VALIDATED --> NORMALIZED
    NORMALIZED --> GEOCODED
```

#### Data Transformation Points

| Stage | Input Example | Transformation | Output Example |
|-------|---------------|----------------|----------------|
| Parse | `"3505 Wittmer Rd, MANSFIELD, OH, 44903-9722"` | Component extraction | `{street, city, state, zip}` |
| Validate | `{state: 'OH'}` | State code verification | `{valid: true}` |
| Normalize | `{city: 'MANSFIELD'}` | Case normalization | `{city_norm: 'Mansfield'}` |
| Geocode | Normalized address object | Provider API call | `{lat: 40.7589, lng: -82.5456}` |

#### Data Persistence Points

The service operates in a stateless manner with the following temporary data handling approach:

| Data Element | Storage Type | Lifetime | Persistence |
|--------------|--------------|----------|-------------|
| Request payload | Memory | Request duration | None |
| Parsed components | Memory | Request duration | None |
| Validation results | Memory | Request duration | None |
| Normalized data | Memory | Request duration | None |
| Geocoding results | Memory | Request duration | None (no cache per C-002) |
| Uploaded CSV files | Filesystem (temp) | Until processed | Deleted after use |

### 5.1.4 External Integration Points

| System Name | Integration Type | Data Exchange Pattern | Protocol/Format |
|-------------|-----------------|----------------------|-----------------|
| US Census Geocoder | Outbound REST | Synchronous Request-Response | HTTPS/JSON |
| Nominatim (OpenStreetMap) | Outbound REST | Synchronous Request-Response | HTTPS/JSON |
| Google Maps API | Outbound REST | Synchronous Request-Response | HTTPS/JSON |
| SmartyStreets | Outbound REST | Synchronous Request-Response | HTTPS/JSON |
| Client Applications | Inbound REST | Synchronous Request-Response | HTTP(S)/JSON |

**Provider Configuration Matrix:**

| Provider | API Key Required | Rate Limit | Timeout | Retry Strategy |
|----------|-----------------|------------|---------|----------------|
| US Census | No | Moderate | 10s | 1 retry |
| Nominatim | No (User-Agent required) | 1 req/sec | 10s | 1 retry |
| Google Maps | Yes (`GOOGLE_MAPS_API_KEY`) | High | 5s | 2 retries |
| SmartyStreets | Yes (Auth ID + Token) | High | 5s | 2 retries |

**Provider Fallback Strategy:**

The recommended provider fallback sequence prioritizes free services before commercial options:
1. **US Census Geocoder** — Free government service for initial attempts
2. **Nominatim (OSM)** — Free fallback for Census failures
3. **Google Maps API** — Commercial fallback for remaining failures

---

## 5.2 COMPONENT DETAILS

### 5.2.1 Input Layer Components

#### Flask Routes (`app/api/routes.py`)

**Purpose and Responsibilities:**
- Define and register RESTful API endpoints
- Handle HTTP request reception and response formation
- Coordinate processing pipeline invocation
- Manage request lifecycle and error responses

**Technologies and Frameworks:**
- Flask 3.1.x web framework
- Werkzeug 3.1.x WSGI utilities
- Python 3.11+ runtime

**Key Interfaces and APIs:**

| Endpoint | Method | Description | Request Format |
|----------|--------|-------------|----------------|
| `/api/address` | POST | Single address processing | JSON payload |
| `/api/addresses` | POST | Batch address processing | JSON array payload |
| `/api/upload` | POST | CSV file upload | multipart/form-data |

**Scaling Considerations:**
- Gunicorn worker processes provide concurrent request handling
- Stateless design enables horizontal scaling across multiple containers
- No shared state between workers

#### Schema Validation (`app/api/schemas.py`)

**Purpose and Responsibilities:**
- Validate incoming request payloads against defined schemas
- Sanitize input data to prevent injection attacks
- Ensure response format consistency
- Provide clear validation error messages

**Key Interfaces:**
- Request schema validation for JSON payloads
- Response schema formatting for consistent output
- Input sanitization for security compliance

#### CSV Handler (`app/utils/csv_handler.py`)

**Purpose and Responsibilities:**
- Parse RFC-4180 compliant CSV files
- Handle embedded delimiters (commas within quoted fields)
- Extract address data from uploaded files
- Manage temporary file storage and cleanup

**Technologies:**
- Python `csv` module for RFC-4180 parsing
- Flask file upload handling (`werkzeug.datastructures.FileStorage`)

**Data Quality Handling:**

| Challenge | Solution |
|-----------|----------|
| Embedded commas | RFC-4180 quote handling |
| Inconsistent casing | Passed to normalizer |
| Whitespace variations | Passed to normalizer |
| Large files | Row limit enforcement (1000 rows) |

### 5.2.2 Processing Layer Components

#### Address Parser (`app/services/parser.py`)

**Purpose and Responsibilities:**
- Extract structured components from single-line address strings
- Parse comma-separated format into discrete fields
- Handle street addresses with directional indicators and abbreviations
- Support the expected "street, city, state, ZIP" pattern

**Technologies:**
- `usaddress` library (≥0.5.10) for U.S. address string parsing
- Python string processing utilities

**Expected Data Elements:**

| Element | Format | Examples |
|---------|--------|----------|
| Street | Free text with abbreviations | "3505 Wittmer Rd", "2607 State Route 603" |
| City | Title case text | "Mansfield", "Butler", "Bellville" |
| State | Two-letter abbreviation | "OH" |
| ZIP | 5-digit or ZIP+4 | "44903", "44903-9722" |

**Output Schema:**
```
{
  street: string,
  city: string,
  state: string,
  zip: string
}
```

#### Validator (`app/services/validator.py`)

**Purpose and Responsibilities:**
- Verify address component completeness
- Validate state codes against U.S. state list
- Check ZIP code format compliance
- Collect and classify validation errors

**Technologies:**
- Python regex library for pattern matching
- Pre-loaded U.S. state code list for validation

**Validation Rules:**

| Rule ID | Field | Pattern/Criteria | Error Type |
|---------|-------|------------------|------------|
| VR-001 | street | Length > 0 after trim | `missing_component` |
| VR-002 | city | Length > 0 after trim | `missing_component` |
| VR-003 | state | Length > 0 after trim | `missing_component` |
| VR-004 | state | Valid U.S. 2-letter code | `invalid_state` |
| VR-005 | zip | Length > 0 after trim | `missing_component` |
| VR-006 | zip | `^\d{5}(-\d{4})?$` | `invalid_zip` |

#### Normalizer (`app/services/normalizer.py`)

**Purpose and Responsibilities:**
- Standardize address data format for consistent output
- Apply case normalization (title case for city, uppercase for state)
- Trim and collapse whitespace
- Split ZIP+4 into component parts

**Normalization Operations:**

| Operation | Input Example | Output Example |
|-----------|---------------|----------------|
| Street Normalization | `"  3505 WITTMER  RD  "` | `"3505 Wittmer Rd"` |
| City Normalization | `"MANSFIELD"` | `"Mansfield"` |
| State Normalization | `" oh "` | `"OH"` |
| ZIP Split (ZIP+4) | `"44903-9722"` | `zip5: "44903", zip4: "9722"` |

**Output Schema:**
```
{
  street_norm: string,
  city_norm: string,
  state_norm: string,
  zip5: string,
  zip4: string | null
}
```

#### Geocoder (`app/services/geocoder.py`)

**Purpose and Responsibilities:**
- Convert normalized addresses to geographic coordinates
- Implement pluggable provider interface for multiple geocoding services
- Handle provider selection and fallback logic
- Manage API timeouts and retry strategies

**Technologies:**
- `geopy` library (≥2.4.1) for geocoding client functionality
- `requests` library (≥2.31.0) for HTTP client operations

**Output Schema:**
```
{
  latitude: float,
  longitude: float,
  provider: string,
  confidence: float (0.0-1.0),
  match_type: string
}
```

### 5.2.3 Cross-Cutting Components

#### Error Handler (`app/utils/error_handler.py`)

**Purpose and Responsibilities:**
- Provide consistent error object structure across all processing stages
- Classify errors by type and stage
- Enrich errors with contextual information (row_index, raw_value)
- Support both single-address and batch processing modes

**Error Schema:**

| Field | Type | Description |
|-------|------|-------------|
| `row_index` | integer | Position in batch (null for single) |
| `raw_value` | string | Original input value |
| `error_type` | string | Classification code |
| `message` | string | Human-readable description |
| `stage` | string | Processing stage where error occurred |

**Error Type Classification:**

| Error Type | Stage | Description |
|------------|-------|-------------|
| `parse_error` | Parsing | Unable to extract components |
| `invalid_state` | Validation | Unrecognized state code |
| `invalid_zip` | Validation | Malformed ZIP code |
| `missing_component` | Validation | Required field absent |
| `normalization_error` | Normalization | Unable to normalize value |
| `geocoding_error` | Geocoding | Provider API failure |
| `geocoding_no_match` | Geocoding | Address not found |

### 5.2.4 Component Interaction Diagrams

#### Single Address Processing Sequence

```mermaid
sequenceDiagram
    participant Client
    participant Routes as Flask Routes
    participant Schemas as Schema Validation
    participant Parser as Address Parser
    participant Validator
    participant Normalizer
    participant Geocoder
    participant Provider as Geocoding Provider
    participant ErrorHandler as Error Handler
    
    Client->>Routes: POST /api/address
    Routes->>Schemas: Validate request
    
    alt Invalid Request
        Schemas-->>Routes: Validation error
        Routes-->>Client: 400 Bad Request
    else Valid Request
        Schemas-->>Routes: Valid payload
        Routes->>Parser: Parse address string
        
        alt Parse Failure
            Parser->>ErrorHandler: parse_error
            ErrorHandler-->>Routes: Error object
            Routes-->>Client: 200 with error details
        else Parse Success
            Parser-->>Routes: Parsed components
            Routes->>Validator: Validate components
            
            alt Validation Failure
                Validator->>ErrorHandler: invalid_state/invalid_zip/missing_component
                ErrorHandler-->>Routes: Error object
                Routes-->>Client: 200 with error details
            else Validation Success
                Validator-->>Routes: Validated data
                Routes->>Normalizer: Normalize data
                Normalizer-->>Routes: Normalized data
                Routes->>Geocoder: Geocode address
                Geocoder->>Provider: HTTP GET with address
                
                alt Geocoding Success
                    Provider-->>Geocoder: Coordinates
                    Geocoder-->>Routes: Geocoded result
                    Routes-->>Client: 200 with success response
                else Geocoding Failure
                    Provider-->>Geocoder: Error/No match
                    Geocoder->>ErrorHandler: geocoding_error/geocoding_no_match
                    ErrorHandler-->>Routes: Error object
                    Routes-->>Client: 200 with error details
                end
            end
        end
    end
```

#### Geocoding Provider Fallback Sequence

```mermaid
sequenceDiagram
    participant Geocoder
    participant Census as US Census
    participant Nominatim
    participant Google as Google Maps
    
    Geocoder->>Census: Request coordinates
    
    alt Census Success
        Census-->>Geocoder: Return coordinates
    else Census Failure
        Census-->>Geocoder: Error/No match
        Geocoder->>Nominatim: Fallback request
        
        alt Nominatim Success
            Nominatim-->>Geocoder: Return coordinates
        else Nominatim Failure
            Nominatim-->>Geocoder: Error/No match
            Geocoder->>Google: Final fallback
            
            alt Google Success
                Google-->>Geocoder: Return coordinates
            else All Providers Failed
                Google-->>Geocoder: Error
                Note over Geocoder: Return geocoding_error
            end
        end
    end
```

### 5.2.5 State Transition Diagrams

#### Address Processing State Machine

```mermaid
stateDiagram-v2
    [*] --> Received: Request arrives
    
    Received --> Parsing: Valid request format
    Received --> Rejected: Invalid request format
    
    Parsing --> Parsed: Components extracted
    Parsing --> ParseFailed: parse_error
    
    Parsed --> Validating: Begin validation
    
    Validating --> Validated: All rules pass
    Validating --> ValidationFailed: Rule violation
    
    Validated --> Normalizing: Begin normalization
    
    Normalizing --> Normalized: Data standardized
    Normalizing --> NormalizationFailed: normalization_error
    
    Normalized --> Geocoding: Begin geocoding
    
    Geocoding --> Geocoded: Coordinates obtained
    Geocoding --> GeocodingFailed: geocoding_error
    Geocoding --> NoMatch: geocoding_no_match
    
    Geocoded --> Completed: Success response
    
    ParseFailed --> ErrorResponse: Error details
    ValidationFailed --> ErrorResponse: Error details
    NormalizationFailed --> ErrorResponse: Error details
    GeocodingFailed --> ErrorResponse: Error details
    NoMatch --> ErrorResponse: Error details
    
    Completed --> [*]
    ErrorResponse --> [*]
    Rejected --> [*]
```

#### Batch Processing State Machine

```mermaid
stateDiagram-v2
    [*] --> BatchReceived: Batch request arrives
    
    BatchReceived --> SizeValidation: Valid request
    BatchReceived --> BatchRejected: Invalid request
    
    SizeValidation --> BatchInitialized: Size ≤ 1000
    SizeValidation --> BatchRejected: Size > 1000
    
    BatchInitialized --> ProcessingItem: Start iteration
    
    ProcessingItem --> ItemSuccess: Address processed
    ProcessingItem --> ItemFailed: Processing error
    
    ItemSuccess --> CheckMore: Add to results
    ItemFailed --> CheckMore: Add to errors
    
    CheckMore --> ProcessingItem: More items
    CheckMore --> Aggregating: No more items
    
    Aggregating --> BatchCompleted: Statistics computed
    
    BatchCompleted --> [*]
    BatchRejected --> [*]
```

---

## 5.3 TECHNICAL DECISIONS

### 5.3.1 Architecture Style Decisions

#### Decision: Stateless Microservice Architecture

**Context:** The Address Geocoding Service requires a design that supports independent processing of address requests while enabling horizontal scalability and operational simplicity.

**Decision:** Adopt a stateless microservice architecture where each request is processed independently without reliance on session state.

**Rationale:**

| Criterion | Evaluation |
|-----------|------------|
| Scalability | Horizontal scaling enabled without state synchronization |
| Simplicity | No session management, affinity, or state replication |
| Reliability | Individual request failures isolated from others |
| Deployment | Rolling deployments without session migration |
| Resource Efficiency | No persistent memory for session storage |

**Trade-offs:**

| Benefit | Trade-off |
|---------|-----------|
| Simple scaling | No request context across calls |
| No session management | Repeated processing for similar requests |
| Fault isolation | No optimization via request affinity |

**Constraints Addressed:** C-001 (No authentication required), C-002 (No caching layer)

#### Decision: Sequential Pipeline Processing Pattern

**Context:** Address data must undergo multiple transformation stages (parse, validate, normalize, geocode) before producing output.

**Decision:** Implement a linear pipeline where each processing stage has a single responsibility and produces well-defined output for the next stage.

**Rationale:**

| Factor | Justification |
|--------|---------------|
| Predictability | Deterministic processing path for all addresses |
| Testability | Each stage testable in isolation |
| Error Localization | Failures attributable to specific stages |
| Maintainability | Stage modifications don't impact others |
| Extensibility | New stages can be inserted without restructuring |

### 5.3.2 Communication Pattern Choices

#### Decision: Synchronous Request-Response

**Context:** Client applications require immediate feedback on address processing results.

**Decision:** Use synchronous HTTP request-response pattern for all API interactions.

**Rationale:**
- Single address processing completes within 500ms target
- Batch processing up to 1000 addresses within acceptable time limits
- No background job infrastructure required for Phase 1
- Simpler client integration with immediate results

**Alternative Considered:** Asynchronous processing with polling/webhooks
- Rejected due to added complexity for Phase 1 requirements
- May be reconsidered for Phase 2 with larger batch sizes

#### Decision: RESTful JSON API

**Context:** The service must integrate with diverse client applications requiring a standardized interface.

**Decision:** Implement RESTful API endpoints with JSON-only request/response format (C-003).

**Rationale:**

| Factor | Justification |
|--------|---------------|
| Ubiquity | JSON universally supported across platforms |
| Simplicity | No XML parsing complexity |
| Tooling | Extensive JSON tooling ecosystem |
| Size | Compact payload format |

### 5.3.3 Data Storage Solution Rationale

#### Decision: Stateless In-Memory Processing (Phase 1)

**Context:** Phase 1 scope explicitly excludes persistent storage (C-002), focusing on core address processing functionality.

**Decision:** Process all data in-memory with no database or cache layer.

**Rationale:**

| Factor | Phase 1 Decision |
|--------|------------------|
| Persistence | Not implemented (deferred to Phase 2) |
| Caching | Not implemented (C-002) |
| Session Storage | Not needed (C-001 - no auth) |
| File Storage | Temporary only, deleted after processing |

**Phase 2 Considerations:**

| Component | Candidate Technologies |
|-----------|----------------------|
| Primary Database | MongoDB, PostgreSQL |
| Cache Layer | Redis |
| Session Store | Redis (if authentication added) |

**Trade-offs:**

| Benefit | Trade-off |
|---------|-----------|
| Operational simplicity | No result caching - repeated geocoding calls |
| Reduced infrastructure | No historical processing data |
| Faster time-to-market | Cannot support address history features |

### 5.3.4 Technology Selection Justification

#### Decision: Python 3.11+ with Flask 3.1.x

**Context:** Select appropriate programming language and web framework for the address processing service.

**Decision:** Python 3.11+ runtime with Flask 3.1.x microframework.

**Rationale:**

| Criterion | Flask Evaluation |
|-----------|------------------|
| Simplicity | Lightweight framework for single-purpose service |
| Ecosystem | Rich library support (usaddress, geopy) |
| Performance | Adequate for target throughput |
| Deployment | Mature WSGI ecosystem (Gunicorn) |
| Maintainability | Clean, readable codebase |

**Key Library Selections:**

| Library | Version | Justification |
|---------|---------|---------------|
| usaddress | ≥0.5.10 | Industry-standard U.S. address parsing |
| geopy | ≥2.4.1 | Provider-agnostic geocoding client |
| gunicorn | ≥23.0.0 | Production-ready WSGI server |

#### Decision: Gunicorn as Production WSGI Server

**Context:** Flask's development server is not suitable for production; a robust WSGI server is required.

**Decision:** Deploy with Gunicorn 23.0.0+ as the production WSGI server.

**Rationale:**
- Pre-fork worker model provides concurrency
- Lightweight memory footprint
- Production-stable since 2010
- CVE-2024-1135 security fix in version 22.0.0+
- Native Flask/WSGI compatibility

**Configuration:**
```
workers = 2 * cpu_count() + 1
worker_class = "sync"
timeout = 30
keepalive = 2
```

### 5.3.5 Architecture Decision Summary

```mermaid
flowchart TB
    subgraph Decisions["Key Architecture Decisions"]
        D1["Stateless<br/>Microservice"]
        D2["Pipeline<br/>Processing"]
        D3["Synchronous<br/>Request-Response"]
        D4["In-Memory<br/>Processing"]
        D5["Flask +<br/>Gunicorn"]
        D6["Pluggable<br/>Geocoding"]
    end
    
    subgraph Drivers["Decision Drivers"]
        DR1["Scalability<br/>Requirements"]
        DR2["Operational<br/>Simplicity"]
        DR3["Phase 1<br/>Scope"]
        DR4["Client<br/>Integration"]
    end
    
    subgraph Constraints["Constraints"]
        C1["C-001: No Auth"]
        C2["C-002: No Cache"]
        C3["C-003: JSON Only"]
    end
    
    DR1 --> D1
    DR2 --> D1
    DR2 --> D2
    DR2 --> D4
    DR4 --> D3
    DR4 --> D5
    DR1 --> D6
    
    C1 --> D4
    C2 --> D4
    C3 --> D3
```

---

## 5.4 CROSS-CUTTING CONCERNS

### 5.4.1 Monitoring and Observability Approach

#### Health Monitoring

The service provides health check endpoints for container orchestration and load balancer integration:

| Endpoint | Purpose | Response |
|----------|---------|----------|
| `/health` | Basic liveness check | 200 OK if service running |
| `/ready` | Readiness check | 200 OK if dependencies available |

#### Metrics Collection

| Metric Category | Metrics | Purpose |
|-----------------|---------|---------|
| Request Metrics | Request count, latency, error rate | API performance |
| Processing Metrics | Parse time, validation time, geocoding time | Pipeline performance |
| Provider Metrics | Provider success rate, latency | External dependency health |
| System Metrics | Memory usage, CPU utilization | Resource monitoring |

#### Observability Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Application Logs | Structured JSON | Event recording |
| Metrics Export | Prometheus format | Metric collection |
| Distributed Tracing | OpenTelemetry (future) | Request tracing |

### 5.4.2 Logging and Tracing Strategy

#### Structured Logging

All application logs use structured JSON format for machine parsing and analysis:

| Log Field | Description | Example |
|-----------|-------------|---------|
| `timestamp` | ISO 8601 timestamp | `2024-01-15T10:30:00Z` |
| `level` | Log level | `INFO`, `ERROR`, `WARNING` |
| `component` | Source component | `parser`, `validator`, `geocoder` |
| `request_id` | Request correlation ID | `uuid-v4` |
| `message` | Human-readable message | Processing status |
| `context` | Additional context | Stage-specific data |

#### Log Levels

| Level | Usage | Example |
|-------|-------|---------|
| DEBUG | Detailed debugging | Component internal state |
| INFO | Normal operations | Request received, processing complete |
| WARNING | Recoverable issues | Provider retry, fallback invoked |
| ERROR | Processing failures | Geocoding error, validation failure |
| CRITICAL | System failures | Service startup failure |

#### PII Redaction

Per security requirements (F-008), address data logged must be redacted or masked:
- Full addresses not logged in production
- Only processing stage and error type recorded
- Request IDs enable correlation without PII exposure

### 5.4.3 Error Handling Patterns

#### Error Classification and Routing

```mermaid
flowchart TB
    subgraph ErrorSources["Error Sources"]
        E_PARSE["Parse Error<br/>parser.py"]
        E_VALID["Validation Error<br/>validator.py"]
        E_NORM["Normalization Error<br/>normalizer.py"]
        E_GEO["Geocoding Error<br/>geocoder.py"]
    end
    
    subgraph ErrorHandler["Error Handler (F-008)"]
        CLASSIFY["Classify Error<br/>by type and stage"]
        ENRICH["Enrich with context<br/>row_index, raw_value"]
        FORMAT["Format error<br/>object"]
    end
    
    subgraph ErrorTypes["Error Type Classification"]
        T_PARSE["parse_error"]
        T_STATE["invalid_state"]
        T_ZIP["invalid_zip"]
        T_MISSING["missing_component"]
        T_NORM["normalization_error"]
        T_GEO["geocoding_error"]
        T_NOMATCH["geocoding_no_match"]
    end
    
    E_PARSE --> CLASSIFY
    E_VALID --> CLASSIFY
    E_NORM --> CLASSIFY
    E_GEO --> CLASSIFY
    
    CLASSIFY --> T_PARSE
    CLASSIFY --> T_STATE
    CLASSIFY --> T_ZIP
    CLASSIFY --> T_MISSING
    CLASSIFY --> T_NORM
    CLASSIFY --> T_GEO
    CLASSIFY --> T_NOMATCH
    
    T_PARSE --> ENRICH
    T_STATE --> ENRICH
    T_ZIP --> ENRICH
    T_MISSING --> ENRICH
    T_NORM --> ENRICH
    T_GEO --> ENRICH
    T_NOMATCH --> ENRICH
    
    ENRICH --> FORMAT
```

#### Error Recovery Strategies

| Error Type | Recovery Strategy | Continuation Behavior |
|------------|-------------------|----------------------|
| Parse errors | Return error details | Single: terminate; Batch: continue |
| Validation errors | Return error details | Single: terminate; Batch: continue |
| Geocoding timeout | Retry with backoff | Up to max retries |
| Provider failure | Fallback to next provider | Cascade through providers |
| Rate limiting | Wait and retry | Exponential backoff |
| All providers fail | Return geocoding_error | Terminate geocoding stage |

#### HTTP Error Responses

| HTTP Status | Condition | Response Body |
|-------------|-----------|---------------|
| 200 OK | Request processed (success or domain error) | JSON with results or errors |
| 400 Bad Request | Invalid request format | Validation error message |
| 413 Payload Too Large | Batch size exceeds limit | Size limit error |
| 415 Unsupported Media Type | Invalid content type | Media type error |
| 500 Internal Server Error | Unexpected server failure | Generic error message |

### 5.4.4 Security Framework

#### Security Architecture

Per constraint C-001, no client authentication is required. Security focuses on input validation and transport security.

```mermaid
flowchart TB
    START(("Request<br/>Arrives")) --> TLS{"TLS/HTTPS<br/>Enabled?"}
    
    TLS -->|Production| NGINX["Nginx terminates<br/>TLS connection"]
    TLS -->|Development| DIRECT["Direct HTTP<br/>(localhost only)"]
    
    NGINX --> VALIDATE_CONTENT["Validate<br/>Content-Type"]
    DIRECT --> VALIDATE_CONTENT
    
    VALIDATE_CONTENT --> CHECK_SIZE{"Payload<br/>Size OK?"}
    CHECK_SIZE -->|No| ERR_413["413 Payload<br/>Too Large"]
    CHECK_SIZE -->|Yes| SANITIZE["Sanitize<br/>Input Data"]
    
    SANITIZE --> CHECK_INJECTION{"SQL/Script<br/>Injection?"}
    CHECK_INJECTION -->|Detected| ERR_400["400 Bad<br/>Request"]
    CHECK_INJECTION -->|Clean| PROCESS["Process<br/>Request"]
    
    PROCESS --> CHECK_FILE{"File<br/>Upload?"}
    CHECK_FILE -->|Yes| VALIDATE_FILE["Validate file<br/>type (CSV only)"]
    CHECK_FILE -->|No| CONTINUE["Continue<br/>Processing"]
    
    VALIDATE_FILE --> FILE_OK{"File Type<br/>Valid?"}
    FILE_OK -->|No| ERR_415["415 Unsupported<br/>Media Type"]
    FILE_OK -->|Yes| CONTINUE
    
    CONTINUE --> FINISH(("Continue<br/>Pipeline"))
    
    ERR_413 --> END(("End"))
    ERR_400 --> END
    ERR_415 --> END
```

#### Security Checkpoint Matrix

| Checkpoint | Location | Check Type | Failure Response |
|------------|----------|------------|------------------|
| TLS Termination | Nginx | Transport security | Connection refused |
| Content-Type | routes.py | Header validation | 415 Unsupported Media Type |
| Payload Size | routes.py | Size limit | 413 Payload Too Large |
| Input Sanitization | schemas.py | Injection prevention | 400 Bad Request |
| File Type | csv_handler.py | MIME type validation | 415 Unsupported Media Type |
| API Key Security | Environment | Credential management | N/A (server-side) |

#### API Key Management

External geocoding provider API keys are managed through environment variables:

| Environment Variable | Provider | Security Practice |
|---------------------|----------|-------------------|
| `GOOGLE_MAPS_API_KEY` | Google Maps | Not committed to repository |
| `SMARTYSTREETS_AUTH_ID` | SmartyStreets | Injected at deployment |
| `SMARTYSTREETS_AUTH_TOKEN` | SmartyStreets | Rotated periodically |
| `GEOCODING_PROVIDER` | Provider selector | Configuration only |

### 5.4.5 Performance Requirements and SLAs

#### Single Request Performance Targets

| Stage | Target Duration | Bottleneck Factor |
|-------|-----------------|-------------------|
| Request Reception | < 10ms | Network latency |
| Parsing | < 50ms | String processing |
| Validation | < 20ms | Rule evaluation |
| Normalization | < 10ms | String transformations |
| Geocoding | < 400ms | External API call |
| Response Formation | < 10ms | JSON serialization |
| **Total** | **< 500ms** | Geocoding API |

#### Batch Processing Targets

| Batch Size | Target Duration | Per-Address Budget |
|------------|-----------------|-------------------|
| 1 address | < 500ms | 500ms |
| 10 addresses | < 6s | 600ms |
| 50 addresses | < 30s | 600ms |
| 100 addresses | < 60s | 600ms |
| 1000 addresses | < 10 min | 600ms |

#### Key Performance Indicators

| KPI | Target | Measurement |
|-----|--------|-------------|
| Parse Success Rate | ≥ 99% | Successful parses / total attempts |
| Validation Coverage | ≥ 95% | Data quality issues detected |
| Geocoding Accuracy | ≥ 90% | Successfully geocoded addresses |
| API Availability | ≥ 99.5% | Uptime percentage |
| Error Response Clarity | 100% | Actionable error messages |

### 5.4.6 Deployment Architecture

#### Production Deployment Stack

```mermaid
flowchart LR
    subgraph Internet["Internet"]
        CLIENT["Client<br/>Applications"]
    end
    
    subgraph LoadBalancer["Load Balancer"]
        NGINX["Nginx<br/>Reverse Proxy<br/>TLS Termination"]
    end
    
    subgraph Container["Docker Container"]
        GUNICORN["Gunicorn<br/>WSGI Server<br/>Multiple Workers"]
        FLASK["Flask<br/>Application"]
    end
    
    subgraph External["External Services"]
        GEO["Geocoding<br/>Provider APIs"]
    end
    
    CLIENT --> NGINX
    NGINX --> GUNICORN
    GUNICORN --> FLASK
    FLASK --> GEO
```

#### CI/CD Pipeline Architecture

```mermaid
flowchart TB
    subgraph Source["Source Control"]
        GIT["GitHub<br/>Repository"]
    end
    
    subgraph CI["CI/CD Platform"]
        GHA["GitHub<br/>Actions"]
    end
    
    subgraph QualityGates["Quality Gates"]
        LINT["Lint Check<br/>Black, Flake8"]
        TYPE["Type Check<br/>MyPy"]
        TEST["Unit Tests<br/>pytest ≥90% coverage"]
    end
    
    subgraph Build["Build Stage"]
        DOCKER_BUILD["Docker Build"]
        DOCKER_TAG["Image Tagging"]
    end
    
    subgraph Deploy["Deployment"]
        STAGING["Staging<br/>Environment"]
        SMOKE["Smoke Tests"]
        PROD["Production<br/>Environment"]
    end
    
    GIT --> GHA
    GHA --> LINT
    LINT --> TYPE
    TYPE --> TEST
    TEST --> DOCKER_BUILD
    DOCKER_BUILD --> DOCKER_TAG
    DOCKER_TAG --> STAGING
    STAGING --> SMOKE
    SMOKE --> PROD
```

#### CI/CD Stage Details

| Stage | Tool | Success Criteria | Duration |
|-------|------|------------------|----------|
| Lint Check | Black, Flake8, isort | Zero violations | < 1 min |
| Type Check | MyPy | Zero type errors | < 2 min |
| Unit Tests | pytest | 100% pass, ≥90% coverage | < 5 min |
| Docker Build | Docker | Image builds successfully | < 3 min |
| Deploy Staging | Docker, AWS | Container starts, health OK | < 5 min |
| Smoke Tests | pytest (integration) | All endpoints respond | < 2 min |
| Deploy Production | Docker, AWS | Manual approval + health OK | < 5 min |

### 5.4.7 Disaster Recovery Considerations

#### Recovery Strategy

Given the stateless architecture and Phase 1 scope, disaster recovery focuses on service availability rather than data recovery:

| Scenario | Recovery Approach | RTO Target |
|----------|-------------------|------------|
| Container failure | Orchestrator restarts container | < 1 min |
| Node failure | Load balancer routes to healthy nodes | < 30s |
| Provider failure | Automatic fallback to alternate provider | Immediate |
| Region failure | Deploy to alternate region (if configured) | < 15 min |

#### Availability Mechanisms

| Mechanism | Implementation | Benefit |
|-----------|----------------|---------|
| Health checks | Kubernetes/ECS liveness probes | Automatic restart on failure |
| Load balancing | Nginx reverse proxy | Traffic distribution |
| Provider fallback | Cascading geocoding providers | External dependency resilience |
| Stateless design | No persistent state | Any instance handles any request |

---

## 5.5 ASSUMPTIONS AND CONSTRAINTS

### 5.5.1 Architectural Assumptions

| ID | Assumption | Architectural Impact |
|----|------------|---------------------|
| A-001 | Input addresses follow "street, city, state, ZIP" format | Parser design expects comma-separated components |
| A-002 | All addresses are U.S.-based | Validation rules limited to U.S. state codes |
| A-003 | Geocoding provider API is available | External dependency with fallback strategy |
| A-004 | Python 3.8+ runtime available | Library compatibility ensured |
| A-005 | Network connectivity for geocoding | Feature availability depends on outbound access |

### 5.5.2 Architectural Constraints

| ID | Constraint | Source | Architectural Impact |
|----|------------|--------|---------------------|
| C-001 | No authentication required | Tech Spec 1.3.2 | No auth layer, security via input validation |
| C-002 | No caching layer implementation | Tech Spec 1.3.2 | Each request calls geocoding provider |
| C-003 | JSON-only response format | Tech Spec 1.3.1 | No XML/CSV output endpoints |
| C-004 | No reverse geocoding | Tech Spec 1.3.2 | Forward geocoding only implemented |
| C-005 | No international addresses | Tech Spec 1.3.2 | U.S. validation and geocoding only |

---

## 5.6 REFERENCES

### 5.6.1 Repository Files Examined

| File/Folder | Relevance |
|-------------|-----------|
| `geoaddress-50-csv.csv` | Sample address data file containing 50 Ohio addresses; used to derive input format specifications and data quality requirements |
| `.git/` | Repository metadata confirming project context |

### 5.6.2 Technical Specification Sections Referenced

| Section | Content Used |
|---------|--------------|
| 1.2 System Overview | Project context, high-level capabilities, success criteria |
| 1.3 Scope | System boundaries, in-scope/out-of-scope features |
| 2.1 Feature Catalog | All 8 features (F-001 through F-008) with specifications |
| 2.6 Assumptions and Constraints | Explicit assumptions (A-001 to A-005) and constraints (C-001 to C-005) |
| 3.3 Open Source Dependencies | Production and development dependency specifications |
| 3.4 Third-Party Services | Geocoding provider details and integration requirements |
| 3.5 Databases & Storage | Stateless architecture, Phase 2 storage considerations |
| 3.6 Development & Deployment | Project structure, Docker configuration, CI/CD pipeline |
| 3.7 Technology Stack Summary | Complete stack diagram and version requirements |
| 4.1 HIGH-LEVEL SYSTEM WORKFLOW | Request-response lifecycle, system boundaries |
| 4.2 CORE BUSINESS PROCESS WORKFLOWS | Single address, batch, and CSV upload workflows |
| 4.3 INTEGRATION WORKFLOWS | Geocoding provider integration and fallback |
| 4.4 DATA FLOW ARCHITECTURE | Address transformation pipeline details |
| 4.5 VALIDATION AND BUSINESS RULES | Validation rules matrix and normalization operations |
| 4.6 ERROR HANDLING WORKFLOWS | Error classification and recovery patterns |
| 4.7 STATE TRANSITION DIAGRAMS | Address and batch processing state machines |
| 4.8 CI/CD PIPELINE WORKFLOW | GitHub Actions pipeline stages |
| 4.9 PERFORMANCE AND TIMING | Time budgets and performance metrics |
| 4.10 SECURITY AND AUTHORIZATION | Security checkpoints and request flow |

# 6. SYSTEM COMPONENTS DESIGN

## 6.1 Core Services Architecture

#### CORE SERVICES ARCHITECTURE

## 6.1 Core Services Architecture

### 6.1.1 Architecture Classification and Applicability

#### Single Microservice Architecture

The Address Geocoding Service implements a **Stateless Microservice Architecture** with a **Sequential Pipeline Processing Pattern** rather than a traditional distributed multi-service architecture. This section documents the service architecture, internal component boundaries, external service integrations, and the scalability and resilience patterns employed.

**Architectural Classification:**

| Attribute | Value | Rationale |
|-----------|-------|-----------|
| **Architecture Style** | Single Stateless Microservice | Independent, single-purpose service with no persistent state |
| **Processing Pattern** | Sequential Pipeline | Linear transformation stages from input to output |
| **Communication Model** | Synchronous Request-Response | Client-initiated HTTP requests with immediate responses |
| **Deployment Model** | Containerized Horizontal Scaling | Docker containers with orchestration support |
| **Inter-Service Communication** | Not Applicable | All processing occurs within a single service boundary |
| **Service Discovery** | Not Required | Single service endpoint with load balancer |

#### Why Traditional Multi-Service Architecture Does Not Apply

This system operates as an independent, single-purpose microservice that transforms raw address strings into structured, geocoded address data. The following characteristics distinguish it from a distributed multi-service architecture:

| Multi-Service Characteristic | This System's Approach |
|------------------------------|------------------------|
| Multiple independently deployable services | Single deployable Flask application |
| Inter-service communication (RPC, messaging) | Internal method calls within one process |
| Service discovery mechanisms | Direct endpoint access via load balancer |
| Distributed data management | Stateless design with no persistent storage |
| Service mesh requirements | Not applicable—single service boundary |

However, the system **does employ** microservice-compatible patterns including stateless design, containerization, horizontal scalability, and external provider integration, which are documented in this section.

```mermaid
flowchart TB
    subgraph SingleService["Address Geocoding Service (Single Microservice)"]
        subgraph InputLayer["Input Layer"]
            ROUTES["Flask Routes<br/>routes.py"]
            SCHEMAS["Schema Validation<br/>schemas.py"]
            CSV["CSV Handler<br/>csv_handler.py"]
        end
        
        subgraph ProcessingLayer["Processing Layer"]
            PARSER["Address Parser<br/>parser.py"]
            VALIDATOR["Validator<br/>validator.py"]
            NORMALIZER["Normalizer<br/>normalizer.py"]
            GEOCODER["Geocoder<br/>geocoder.py"]
        end
        
        subgraph CrossCutting["Cross-Cutting"]
            ERRORS["Error Handler<br/>error_handler.py"]
        end
    end
    
    subgraph ExternalServices["External Geocoding Services"]
        CENSUS["US Census"]
        NOMINATIM["Nominatim"]
        GOOGLE["Google Maps"]
        SMARTY["SmartyStreets"]
    end
    
    ROUTES --> SCHEMAS
    ROUTES --> CSV
    SCHEMAS --> PARSER
    CSV --> PARSER
    PARSER --> VALIDATOR
    VALIDATOR --> NORMALIZER
    NORMALIZER --> GEOCODER
    GEOCODER --> CENSUS
    GEOCODER --> NOMINATIM
    GEOCODER --> GOOGLE
    GEOCODER --> SMARTY
    
    PARSER -.-> ERRORS
    VALIDATOR -.-> ERRORS
    NORMALIZER -.-> ERRORS
    GEOCODER -.-> ERRORS
```

---

### 6.1.2 Service Components

#### 6.1.2.1 Internal Component Boundaries

Although the system operates as a single microservice, it maintains clear internal component boundaries through a layered architecture with well-defined responsibilities.

**Layered Architecture Overview:**

| Layer | Components | Responsibility | Dependencies |
|-------|------------|----------------|--------------|
| **Input Layer** | Flask Routes, Schema Validation, CSV Handler | Request reception, validation, parsing | Flask framework |
| **Processing Layer** | Parser, Validator, Normalizer, Geocoder | Sequential address transformation | usaddress, geopy libraries |
| **Cross-Cutting Layer** | Error Handler | Consistent error reporting across all stages | None |
| **Infrastructure Layer** | Nginx, Gunicorn, Docker | HTTP handling, process management, containerization | System-level |

**Component Responsibility Matrix:**

| Component | Path | Primary Responsibility | Input | Output |
|-----------|------|------------------------|-------|--------|
| Flask Routes | `app/api/routes.py` | HTTP request handling, endpoint definitions | HTTP requests | HTTP responses |
| Schema Validation | `app/api/schemas.py` | Request/response validation, input sanitization | Raw payloads | Validated data |
| CSV Handler | `app/utils/csv_handler.py` | RFC-4180 CSV parsing, file upload handling | CSV files | Address records |
| Address Parser | `app/services/parser.py` | Extract components from address strings | Address strings | Parsed components |
| Validator | `app/services/validator.py` | Verify completeness, format, state codes | Parsed components | Validated data |
| Normalizer | `app/services/normalizer.py` | Standardize casing, whitespace, ZIP format | Validated data | Normalized data |
| Geocoder | `app/services/geocoder.py` | Convert addresses to coordinates | Normalized data | Geocoded results |
| Error Handler | `app/utils/error_handler.py` | Structured error reporting with stage tracking | Error events | Error objects |

#### 6.1.2.2 API Service Boundaries

The service exposes a well-defined REST API boundary for external client interaction:

| Endpoint | Method | Description | Request Format | Response Format |
|----------|--------|-------------|----------------|-----------------|
| `/api/address` | POST | Single address processing | JSON payload | JSON |
| `/api/addresses` | POST | Batch address processing (≤1000) | JSON array | JSON |
| `/api/upload` | POST | CSV file upload processing | multipart/form-data | JSON |
| `/health` | GET | Liveness check | N/A | JSON |
| `/ready` | GET | Readiness check | N/A | JSON |

#### 6.1.2.3 Internal Communication Pattern

All internal communication within the service uses **synchronous method invocation** following a pipeline pattern:

```mermaid
sequenceDiagram
    participant Client
    participant Routes as Flask Routes
    participant Schema as Schema Validation
    participant Parser as Address Parser
    participant Validator
    participant Normalizer
    participant Geocoder
    participant Provider as External Provider
    
    Client->>Routes: POST /api/address
    Routes->>Schema: validate_request(payload)
    Schema-->>Routes: validated_data
    
    Routes->>Parser: parse(address_string)
    Parser-->>Routes: parsed_components
    
    Routes->>Validator: validate(parsed_components)
    Validator-->>Routes: validated_data
    
    Routes->>Normalizer: normalize(validated_data)
    Normalizer-->>Routes: normalized_data
    
    Routes->>Geocoder: geocode(normalized_data)
    Geocoder->>Provider: HTTP GET (external call)
    Provider-->>Geocoder: coordinates
    Geocoder-->>Routes: geocoded_result
    
    Routes-->>Client: JSON response
```

**Communication Characteristics:**

| Aspect | Internal (Intra-Service) | External (Geocoding Providers) |
|--------|--------------------------|--------------------------------|
| Protocol | Direct Python method calls | HTTPS REST API |
| Latency | Microseconds | 100-500 milliseconds |
| Failure Handling | Exception propagation | Retry with fallback |
| Data Format | Python objects | JSON over HTTP |

---

### 6.1.3 External Service Integration

#### 6.1.3.1 Geocoding Provider Architecture

The service implements a **pluggable provider interface** for external geocoding services, enabling vendor flexibility and fault tolerance through a cascading fallback strategy.

**Provider Configuration Matrix:**

| Provider | API Key Required | Rate Limit | Timeout | Retry Strategy | Cost |
|----------|------------------|------------|---------|----------------|------|
| US Census | No | Moderate | 10s | 1 retry | Free |
| Nominatim (OSM) | No (User-Agent required) | 1 req/sec | 10s | 1 retry | Free |
| Google Maps | Yes (`GOOGLE_MAPS_API_KEY`) | High | 5s | 2 retries | Paid |
| SmartyStreets | Yes (Auth ID + Token) | High | 5s | 2 retries | Paid |

**Environment Variables for Provider Configuration:**

| Variable | Provider | Purpose |
|----------|----------|---------|
| `GEOCODING_PROVIDER` | All | Provider selection (census, nominatim, google, smartystreets, fallback) |
| `GOOGLE_MAPS_API_KEY` | Google Maps | API authentication |
| `SMARTYSTREETS_AUTH_ID` | SmartyStreets | API authentication |
| `SMARTYSTREETS_AUTH_TOKEN` | SmartyStreets | API authentication |

#### 6.1.3.2 Provider Fallback Strategy

The recommended fallback sequence prioritizes free government and open-source services before commercial providers:

```mermaid
flowchart TB
    START((Start)) --> RECEIVE["Receive normalized address"]
    RECEIVE --> CHECK_MODE{"Provider<br/>Mode?"}
    
    CHECK_MODE -->|"Single Provider"| SINGLE["Call configured provider"]
    CHECK_MODE -->|"Fallback Mode"| FALLBACK_START["Start fallback sequence"]
    
    SINGLE --> SINGLE_OK{"Success?"}
    SINGLE_OK -->|Yes| RETURN_RESULT["Return geocoded result"]
    SINGLE_OK -->|No| RETURN_ERROR["Return geocoding_error"]
    
    subgraph FallbackSequence["Fallback Provider Cascade"]
        FALLBACK_START --> TRY_CENSUS["1. US Census<br/>(Free, Government)"]
        TRY_CENSUS --> CENSUS_OK{"Success?"}
        CENSUS_OK -->|No| TRY_NOM["2. Nominatim<br/>(Free, OpenStreetMap)"]
        CENSUS_OK -->|Yes| FB_SUCCESS["Return result"]
        TRY_NOM --> NOM_OK{"Success?"}
        NOM_OK -->|No| TRY_GOOGLE["3. Google Maps<br/>(Commercial)"]
        NOM_OK -->|Yes| FB_SUCCESS
        TRY_GOOGLE --> GOOGLE_OK{"Success?"}
        GOOGLE_OK -->|No| ALL_FAILED["All providers failed"]
        GOOGLE_OK -->|Yes| FB_SUCCESS
    end
    
    FB_SUCCESS --> RETURN_RESULT
    ALL_FAILED --> RETURN_ERROR
    
    RETURN_RESULT --> FINISH((End))
    RETURN_ERROR --> FINISH
```

**Fallback Decision Criteria:**

| Failure Type | Action | Next Step |
|--------------|--------|-----------|
| Connection timeout | Log warning | Try next provider |
| HTTP 5xx error | Retry with backoff | If retries exhausted, try next provider |
| HTTP 429 (rate limit) | Wait and retry | If persistent, try next provider |
| HTTP 4xx error | Log error | Try next provider |
| No match found | Return `geocoding_no_match` | Do not cascade (valid result) |
| All providers fail | Return `geocoding_error` | Terminate geocoding stage |

---

### 6.1.4 Scalability Design

#### 6.1.4.1 Horizontal Scaling Approach

The stateless architecture enables straightforward horizontal scaling through container replication:

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        C1["Client 1"]
        C2["Client 2"]
        C3["Client N"]
    end
    
    subgraph LoadBalancer["Load Balancer Layer"]
        NGINX["Nginx<br/>Reverse Proxy<br/>TLS Termination"]
    end
    
    subgraph ContainerCluster["Container Cluster"]
        subgraph Instance1["Container Instance 1"]
            G1["Gunicorn"]
            F1["Flask App"]
        end
        subgraph Instance2["Container Instance 2"]
            G2["Gunicorn"]
            F2["Flask App"]
        end
        subgraph Instance3["Container Instance N"]
            G3["Gunicorn"]
            F3["Flask App"]
        end
    end
    
    subgraph ExternalAPIs["External Geocoding APIs"]
        GEO["Geocoding<br/>Providers"]
    end
    
    C1 --> NGINX
    C2 --> NGINX
    C3 --> NGINX
    
    NGINX --> G1
    NGINX --> G2
    NGINX --> G3
    
    G1 --> F1
    G2 --> F2
    G3 --> F3
    
    F1 --> GEO
    F2 --> GEO
    F3 --> GEO
```

**Scaling Enablers:**

| Mechanism | Implementation | Scalability Benefit |
|-----------|----------------|---------------------|
| Stateless Design | No session state between requests (C-001) | Any instance can handle any request |
| Container Orchestration | Docker with Kubernetes/ECS | Automatic scaling based on metrics |
| Gunicorn Workers | `workers = 2 * cpu_count() + 1` | Concurrent request handling per container |
| Load Balancing | Nginx reverse proxy | Traffic distribution across instances |
| No Shared State | No database or cache dependency (C-002) | Zero coordination overhead |

#### 6.1.4.2 Auto-Scaling Configuration

**Recommended Auto-Scaling Triggers:**

| Metric | Threshold | Action | Cooldown |
|--------|-----------|--------|----------|
| CPU Utilization | > 70% average | Scale out (add instance) | 300s |
| CPU Utilization | < 30% average | Scale in (remove instance) | 600s |
| Request Queue Depth | > 100 pending | Scale out | 120s |
| Memory Utilization | > 80% | Scale out | 300s |
| Error Rate | > 5% | Alert (do not auto-scale) | N/A |

**Scaling Limits:**

| Parameter | Minimum | Maximum | Rationale |
|-----------|---------|---------|-----------|
| Container Instances | 2 | 20 | High availability minimum; cost control maximum |
| Gunicorn Workers per Instance | 3 | 9 | Based on CPU cores (2n+1 formula) |
| Memory per Instance | 256 MB | 1 GB | Flask application footprint |

#### 6.1.4.3 Resource Allocation Strategy

**Per-Container Resource Allocation:**

| Resource | Request (Minimum) | Limit (Maximum) | Rationale |
|----------|-------------------|-----------------|-----------|
| CPU | 0.25 cores | 1.0 core | Processing is I/O-bound (geocoding API) |
| Memory | 256 MB | 512 MB | Flask + Gunicorn + request buffers |
| Ephemeral Storage | 100 MB | 500 MB | Temporary CSV file storage |

**Gunicorn Worker Configuration:**

```python
# gunicorn.conf.py

bind = "0.0.0.0:8000"
workers = 2 * cpu_count() + 1  # Dynamic based on container CPU allocation
worker_class = "sync"          # Sync workers for I/O-bound workloads
timeout = 30                   # Request timeout
keepalive = 2                  # HTTP keep-alive
max_requests = 1000            # Worker recycling for memory management
max_requests_jitter = 50       # Stagger worker restarts
```

#### 6.1.4.4 Performance Optimization Techniques

**Request Processing Optimization:**

| Technique | Implementation | Performance Impact |
|-----------|----------------|-------------------|
| Compiled Regex Patterns | Pre-compile validation patterns at startup | 10-20% faster validation |
| Pre-loaded State List | Load U.S. state codes once at initialization | Eliminates repeated I/O |
| Connection Keep-Alive | Reuse HTTP connections to geocoding providers | Reduced connection overhead |
| Response Streaming | Stream large batch responses | Lower memory footprint |

**Performance Time Budget (Single Request):**

| Stage | Target Duration | Optimization Strategy |
|-------|-----------------|----------------------|
| Request Reception | < 10ms | Keep-alive connections |
| Parsing | < 50ms | Compiled regex patterns |
| Validation | < 20ms | Pre-loaded state list |
| Normalization | < 10ms | In-place string mutations |
| Geocoding | < 400ms | Provider selection, timeouts |
| Response Formation | < 10ms | Efficient JSON serialization |
| **Total** | **< 500ms** | Geocoding is primary bottleneck |

```mermaid
gantt
    title Single Address Request Time Budget (500ms Target)
    dateFormat X
    axisFormat %L ms
    
    section Request
    Reception and Validation    :0, 10
    
    section Pipeline
    Parsing                     :10, 60
    Validation                  :60, 80
    Normalization               :80, 90
    
    section External
    Geocoding API Call          :90, 490
    
    section Response
    Response Formation          :490, 500
```

#### 6.1.4.5 Batch Processing Scalability

**Batch Processing Targets:**

| Batch Size | Target Duration | Per-Address Budget | Processing Mode |
|------------|-----------------|-------------------|-----------------|
| 1 address | < 500ms | 500ms | Synchronous |
| 10 addresses | < 6s | 600ms | Sequential |
| 50 addresses | < 30s | 600ms | Sequential |
| 100 addresses | < 60s | 600ms | Sequential |
| 1000 addresses | < 10 min | 600ms | Sequential |

**Batch Size Constraint:**
Per system constraints, batch processing is limited to 1000 addresses per request to prevent resource exhaustion and maintain predictable response times.

---

### 6.1.5 Resilience Patterns

#### 6.1.5.1 Fault Tolerance Mechanisms

The service implements multiple fault tolerance mechanisms to handle failures gracefully:

```mermaid
flowchart TB
    subgraph FaultTolerance["Fault Tolerance Mechanisms"]
        subgraph RequestLevel["Request-Level Resilience"]
            INPUT_VAL["Input Validation<br/>Reject malformed requests early"]
            TIMEOUT["Request Timeouts<br/>30s maximum per request"]
            GRACEFUL["Graceful Degradation<br/>Return partial results in batch"]
        end
        
        subgraph ProviderLevel["Provider-Level Resilience"]
            RETRY["Retry with Backoff<br/>Exponential backoff on failures"]
            FALLBACK["Provider Fallback<br/>Cascade through providers"]
            CIRCUIT["Rate Limit Handling<br/>Wait and retry on 429"]
        end
        
        subgraph InfraLevel["Infrastructure-Level Resilience"]
            HEALTH["Health Checks<br/>/health and /ready endpoints"]
            RESTART["Auto-Restart<br/>Container orchestrator"]
            LB["Load Balancing<br/>Route around failures"]
        end
    end
```

**Error Recovery Strategy Matrix:**

| Error Type | Stage | Recovery Strategy | Batch Behavior |
|------------|-------|-------------------|----------------|
| `parse_error` | Parsing | Return error details | Continue with next address |
| `invalid_state` | Validation | Return error details | Continue with next address |
| `invalid_zip` | Validation | Return error details | Continue with next address |
| `missing_component` | Validation | Return error details | Continue with next address |
| `normalization_error` | Normalization | Return error details | Continue with next address |
| `geocoding_error` | Geocoding | Retry, then fallback | Continue with next address |
| `geocoding_no_match` | Geocoding | Return no-match result | Continue with next address |

#### 6.1.5.2 Retry and Backoff Configuration

**Geocoding Provider Retry Policy:**

| Provider | Max Retries | Initial Backoff | Backoff Multiplier | Max Backoff |
|----------|-------------|-----------------|-------------------|-------------|
| US Census | 1 | 1s | 2x | 5s |
| Nominatim | 1 | 2s | 2x | 10s |
| Google Maps | 2 | 0.5s | 2x | 5s |
| SmartyStreets | 2 | 0.5s | 2x | 5s |

```mermaid
flowchart TB
    START((Start)) --> CALL["Call geocoding provider API"]
    CALL --> CHECK{"Response<br/>Status?"}
    
    CHECK -->|"200 OK"| PARSE["Parse result"]
    CHECK -->|"429 Rate Limited"| RATE_WAIT["Wait and retry"]
    CHECK -->|"5xx Server Error"| CHECK_RETRY{"Retry<br/>count < max?"}
    CHECK -->|"4xx Client Error"| CLIENT_ERR["Log error"]
    CHECK -->|"Timeout"| CHECK_RETRY
    
    PARSE --> HAS_MATCH{"Match<br/>found?"}
    HAS_MATCH -->|Yes| RETURN_SUCCESS["Return coordinates"]
    HAS_MATCH -->|No| RETURN_NOMATCH["Return geocoding_no_match"]
    
    CHECK_RETRY -->|Yes| BACKOFF["Exponential backoff"]
    CHECK_RETRY -->|No| PROVIDER_FAILED["Provider failed"]
    
    BACKOFF --> CALL
    RATE_WAIT --> CALL
    
    PROVIDER_FAILED --> CHECK_FALLBACK{"Fallback<br/>enabled?"}
    CHECK_FALLBACK -->|Yes| TRY_NEXT["Try next provider"]
    CHECK_FALLBACK -->|No| RETURN_ERROR["Return geocoding_error"]
    
    CLIENT_ERR --> CHECK_FALLBACK
    TRY_NEXT --> CALL
    
    RETURN_SUCCESS --> FINISH((End))
    RETURN_NOMATCH --> FINISH
    RETURN_ERROR --> FINISH
```

#### 6.1.5.3 Health Check Implementation

**Health Endpoints:**

| Endpoint | Purpose | Success Criteria | Failure Response |
|----------|---------|------------------|------------------|
| `/health` | Liveness probe | Flask application responding | 503 Service Unavailable |
| `/ready` | Readiness probe | Dependencies available | 503 Service Unavailable |

**Health Check Configuration for Orchestrators:**

| Parameter | Liveness Probe | Readiness Probe |
|-----------|----------------|-----------------|
| Endpoint | `/health` | `/ready` |
| Initial Delay | 10s | 15s |
| Period | 15s | 10s |
| Timeout | 5s | 5s |
| Failure Threshold | 3 | 3 |
| Success Threshold | 1 | 1 |

#### 6.1.5.4 Disaster Recovery Procedures

**Recovery Strategy by Scenario:**

| Scenario | Detection | Recovery Approach | RTO Target |
|----------|-----------|-------------------|------------|
| Container failure | Health check failure | Orchestrator restarts container | < 1 min |
| Node failure | Node health monitoring | Load balancer routes to healthy nodes | < 30s |
| Provider failure | HTTP error responses | Automatic fallback to alternate provider | Immediate |
| Region failure | Cross-region monitoring | Deploy to alternate region (if configured) | < 15 min |
| Complete outage | External monitoring | Manual intervention, redeploy from CI/CD | < 30 min |

**Recovery Procedures:**

1. **Container Restart (Automatic)**
   - Orchestrator detects failed health check
   - Container terminated and restarted
   - Traffic routed to healthy instances during restart

2. **Provider Failover (Automatic)**
   - Geocoder detects provider failure
   - Fallback provider selected automatically
   - Warning logged for operations team

3. **Region Failover (Manual/Semi-Automatic)**
   - Deploy application to alternate region
   - Update DNS or load balancer routing
   - Verify health endpoints in new region

#### 6.1.5.5 Service Degradation Policies

**Graceful Degradation Strategy:**

| Condition | Degradation Level | User Impact | Recovery Action |
|-----------|-------------------|-------------|-----------------|
| All geocoding providers unavailable | Partial service | Addresses parsed and normalized but not geocoded | Return results with `geocoding_error` |
| High latency from provider | Reduced throughput | Increased response times | Automatic timeout after 10s per provider |
| Rate limiting active | Throttled service | Some requests delayed | Exponential backoff with retry |
| Memory pressure | Restricted batch size | Larger batches rejected | Reduce max batch size temporarily |

**Batch Processing Degradation:**

In batch processing mode, the system continues processing remaining addresses even when individual addresses fail:

```mermaid
stateDiagram-v2
    [*] --> BatchReceived: Batch request arrives
    
    BatchReceived --> SizeValidation: Valid request format
    BatchReceived --> BatchRejected: Invalid format
    
    SizeValidation --> BatchInitialized: Size ≤ 1000
    SizeValidation --> BatchRejected: Size > 1000
    
    BatchInitialized --> ProcessingItem: Start iteration
    
    ProcessingItem --> ItemSuccess: Address processed successfully
    ProcessingItem --> ItemFailed: Processing error
    
    ItemSuccess --> CheckMore: Add to results array
    ItemFailed --> CheckMore: Add to errors array
    
    CheckMore --> ProcessingItem: More items remain
    CheckMore --> Aggregating: No more items
    
    Aggregating --> BatchCompleted: Compute statistics
    
    BatchCompleted --> [*]
    BatchRejected --> [*]
```

---

### 6.1.6 Deployment Architecture

#### 6.1.6.1 Production Stack

The production deployment stack provides TLS termination, load balancing, and container orchestration:

```mermaid
flowchart LR
    subgraph Internet["Internet"]
        CLIENT["Client<br/>Applications"]
    end
    
    subgraph LoadBalancer["Load Balancer"]
        NGINX["Nginx<br/>Reverse Proxy<br/>TLS Termination"]
    end
    
    subgraph Container["Docker Container"]
        GUNICORN["Gunicorn<br/>WSGI Server<br/>Multiple Workers"]
        FLASK["Flask<br/>Application"]
    end
    
    subgraph External["External Services"]
        GEO["Geocoding<br/>Provider APIs"]
    end
    
    CLIENT --> NGINX
    NGINX --> GUNICORN
    GUNICORN --> FLASK
    FLASK --> GEO
```

#### 6.1.6.2 Container Configuration

**Docker Container Specification:**

| Component | Technology | Version | Purpose |
|-----------|------------|---------|---------|
| Base Image | python | 3.11-slim | Minimal Python runtime |
| Framework | Flask | ≥ 3.1.0 | Web application framework |
| WSGI Server | Gunicorn | ≥ 23.0.0 | Production HTTP server |
| Reverse Proxy | Nginx | Latest | TLS termination, load balancing |

**Container Resource Requirements:**

| Environment | CPU Request | CPU Limit | Memory Request | Memory Limit |
|-------------|-------------|-----------|----------------|--------------|
| Development | 0.1 core | 0.5 core | 128 MB | 256 MB |
| Staging | 0.25 core | 0.5 core | 256 MB | 512 MB |
| Production | 0.25 core | 1.0 core | 256 MB | 512 MB |

#### 6.1.6.3 CI/CD Pipeline Integration

The deployment architecture integrates with the CI/CD pipeline for automated deployments:

```mermaid
flowchart TB
    subgraph Source["Source Control"]
        GIT["GitHub<br/>Repository"]
    end
    
    subgraph CI["CI/CD Platform"]
        GHA["GitHub<br/>Actions"]
    end
    
    subgraph QualityGates["Quality Gates"]
        LINT["Lint Check<br/>Black, Flake8"]
        TYPE["Type Check<br/>MyPy"]
        TEST["Unit Tests<br/>pytest ≥90% coverage"]
    end
    
    subgraph Build["Build Stage"]
        DOCKER_BUILD["Docker Build"]
        DOCKER_TAG["Image Tagging"]
    end
    
    subgraph Deploy["Deployment"]
        STAGING["Staging<br/>Environment"]
        SMOKE["Smoke Tests"]
        PROD["Production<br/>Environment"]
    end
    
    GIT --> GHA
    GHA --> LINT
    LINT --> TYPE
    TYPE --> TEST
    TEST --> DOCKER_BUILD
    DOCKER_BUILD --> DOCKER_TAG
    DOCKER_TAG --> STAGING
    STAGING --> SMOKE
    SMOKE --> PROD
```

**Deployment Stage Requirements:**

| Stage | Success Criteria | Duration Target | Failure Action |
|-------|------------------|-----------------|----------------|
| Lint Check | Zero violations | < 1 min | Block deployment |
| Type Check | Zero type errors | < 2 min | Block deployment |
| Unit Tests | 100% pass, ≥90% coverage | < 5 min | Block deployment |
| Docker Build | Image builds successfully | < 3 min | Block deployment |
| Staging Deploy | Health checks pass | < 5 min | Block production |
| Smoke Tests | All endpoints respond | < 2 min | Block production |
| Production Deploy | Health checks pass | < 5 min | Automatic rollback |

---

### 6.1.7 Monitoring and Observability

#### 6.1.7.1 Health Monitoring

| Endpoint | Purpose | Response | Usage |
|----------|---------|----------|-------|
| `/health` | Liveness check | 200 OK if service running | Container orchestrator |
| `/ready` | Readiness check | 200 OK if dependencies available | Load balancer |

#### 6.1.7.2 Key Performance Indicators

| KPI | Target | Measurement | Alert Threshold |
|-----|--------|-------------|-----------------|
| API Availability | ≥ 99.5% | Successful responses / total requests | < 99% |
| Parse Success Rate | ≥ 99% | Successful parses / total attempts | < 95% |
| Geocoding Success Rate | ≥ 90% | Successfully geocoded / total addresses | < 80% |
| P95 Latency | < 500ms | 95th percentile response time | > 1000ms |
| Error Rate | < 1% | Error responses / total requests | > 5% |

#### 6.1.7.3 Logging Strategy

All application logs use structured JSON format for machine parsing:

| Log Field | Description | Example |
|-----------|-------------|---------|
| `timestamp` | ISO 8601 timestamp | `2024-01-15T10:30:00Z` |
| `level` | Log level | `INFO`, `ERROR`, `WARNING` |
| `component` | Source component | `parser`, `validator`, `geocoder` |
| `request_id` | Request correlation ID | `uuid-v4` |
| `message` | Human-readable message | Processing status |
| `context` | Additional context | Stage-specific data |

---

### 6.1.8 References

#### Technical Specification Sections Referenced

- `5.1 HIGH-LEVEL ARCHITECTURE` - Architecture style, system boundaries, core components, data flow
- `5.2 COMPONENT DETAILS` - Input/Processing/Cross-cutting components, interaction diagrams
- `5.3 TECHNICAL DECISIONS` - Architecture rationale, communication patterns
- `5.4 CROSS-CUTTING CONCERNS` - Monitoring, logging, error handling, security, performance, deployment
- `5.5 ASSUMPTIONS AND CONSTRAINTS` - Architectural assumptions and constraints (C-001 through C-005)
- `3.6 Development & Deployment` - Project structure, Docker, Gunicorn, CI/CD
- `4.3 INTEGRATION WORKFLOWS` - Geocoding provider integration patterns
- `4.6 ERROR HANDLING WORKFLOWS` - Error classification and recovery strategies
- `4.9 PERFORMANCE AND TIMING CONSIDERATIONS` - Performance targets and timing budgets

#### Source Files Referenced

- `app/api/routes.py` - Flask route definitions and endpoint handlers
- `app/api/schemas.py` - Request/response schema validation
- `app/services/parser.py` - Address parsing logic using usaddress library
- `app/services/validator.py` - Address component validation rules
- `app/services/normalizer.py` - Data normalization and standardization
- `app/services/geocoder.py` - Geocoding provider interface and fallback logic
- `app/utils/csv_handler.py` - RFC-4180 CSV file processing
- `app/utils/error_handler.py` - Structured error reporting
- `gunicorn.conf.py` - Production WSGI server configuration
- `Dockerfile` - Container build specification

## 6.2 Database Design

#### TECHNICAL DESIGN SPECIFICATIONS

## 6.2 Database Design

### 6.2.1 Section Applicability Statement

**Database Design is not applicable to this Phase 1 implementation** of the Address Geocoding Service. The system operates as a stateless microservice with in-memory data processing, explicitly excluding persistent storage from the current scope.

This section documents:
- The architectural rationale for the stateless design
- The in-memory data handling strategy currently employed
- Phase 2 considerations for future database implementation
- Compliance and data management within the stateless context

#### 6.2.1.1 Rationale for Non-Applicability

The exclusion of database components from Phase 1 is based on explicit architectural decisions and project constraints:

| Constraint ID | Constraint | Source | Impact on Database Design |
|---------------|------------|--------|---------------------------|
| C-001 | No authentication required | Tech Spec 1.3.2 | No session or user data storage needed |
| C-002 | No caching layer implementation | Tech Spec 1.3.2 | No geocoding result persistence |
| Phase 1 Scope | Persistent storage deferred | Tech Spec 1.3.2 | Database selection deferred to Phase 2 |

#### 6.2.1.2 Explicitly Excluded Storage Components

| Storage Type | Phase 1 Status | Rationale |
|--------------|----------------|-----------|
| **Relational Database** | Not Implemented | Deferred to Phase 2 for address record persistence |
| **Document Database** | Not Implemented | Deferred to Phase 2 evaluation |
| **Cache Layer** | Not Implemented | Optimization deferred per constraint C-002 |
| **Session Storage** | Not Implemented | Stateless operation model (C-001) |
| **Persistent File Storage** | Not Implemented | In-memory processing with temporary files only |

---

### 6.2.2 In-Memory Data Architecture

Although traditional database design is not applicable, the Address Geocoding Service implements a well-defined in-memory data architecture that processes all address data within the request lifecycle.

#### 6.2.2.1 Data Handling Strategy Overview

```mermaid
flowchart LR
    subgraph Input["Request Input"]
        CSV["CSV Upload<br/>(Temporary File)"]
        JSON["JSON Payload<br/>(In-Memory)"]
    end
    
    subgraph Processing["In-Memory Processing"]
        PARSE["Parse<br/>Address"]
        VALIDATE["Validate<br/>Components"]
        NORMALIZE["Normalize<br/>Format"]
        GEOCODE["Geocode<br/>Address"]
    end
    
    subgraph Output["Response Output"]
        RESP["JSON Response<br/>(Data Discarded)"]
    end
    
    CSV --> PARSE
    JSON --> PARSE
    PARSE --> VALIDATE
    VALIDATE --> NORMALIZE
    NORMALIZE --> GEOCODE
    GEOCODE --> RESP
```

#### 6.2.2.2 Data Element Lifecycle

All data within the Address Geocoding Service exists only for the duration of a single request. The following table documents the lifecycle characteristics of each data element:

| Data Element | Storage Type | Lifetime | Persistence | Disposal Method |
|--------------|--------------|----------|-------------|-----------------|
| Request payload | Memory | Request duration | None | Garbage collected |
| Parsed address components | Memory | Request duration | None | Garbage collected |
| Validation results | Memory | Request duration | None | Garbage collected |
| Normalized address data | Memory | Request duration | None | Garbage collected |
| Geocoding API responses | Memory | Request duration | None (no cache) | Garbage collected |
| Uploaded CSV files | Filesystem (temp) | Until processed | Deleted after use | Explicit deletion |
| Error detail objects | Memory | Request duration | None | Garbage collected |
| Request correlation IDs | Memory | Request duration | None | Garbage collected |

#### 6.2.2.3 Temporary File Handling

CSV file uploads represent the only filesystem interaction in the system:

```mermaid
flowchart TB
    subgraph Upload["File Upload Process"]
        RECEIVE["Receive multipart<br/>form-data"]
        WRITE["Write to<br/>/tmp/upload_*.csv"]
        VALIDATE_FILE["Validate<br/>file type"]
    end
    
    subgraph Process["Processing"]
        READ["Read CSV<br/>contents"]
        PARSE_ROWS["Parse<br/>address rows"]
        PROCESS_BATCH["Process<br/>batch"]
    end
    
    subgraph Cleanup["Cleanup"]
        DELETE["Delete<br/>temporary file"]
        RETURN["Return<br/>JSON response"]
    end
    
    RECEIVE --> WRITE
    WRITE --> VALIDATE_FILE
    VALIDATE_FILE --> READ
    READ --> PARSE_ROWS
    PARSE_ROWS --> PROCESS_BATCH
    PROCESS_BATCH --> DELETE
    DELETE --> RETURN
```

| Aspect | Implementation |
|--------|----------------|
| Storage Location | System temporary directory (`/tmp/`) |
| Naming Convention | `upload_<uuid>.csv` |
| Maximum File Size | Configurable (default: 10MB) |
| Cleanup Trigger | Immediately after processing completes |
| Cleanup on Error | Guaranteed deletion via `finally` block |

---

### 6.2.3 Data Models and Structures

Although data is not persisted, the Address Geocoding Service uses well-defined data structures throughout the processing pipeline. These structures serve as the logical data model for the system.

#### 6.2.3.1 Address Data Model

The core address data structure transforms through the processing pipeline:

```mermaid
erDiagram
    RAW_INPUT ||--o| PARSED_ADDRESS : "parses to"
    PARSED_ADDRESS ||--o| VALIDATED_ADDRESS : "validates to"
    VALIDATED_ADDRESS ||--o| NORMALIZED_ADDRESS : "normalizes to"
    NORMALIZED_ADDRESS ||--o| GEOCODED_ADDRESS : "geocodes to"
    
    RAW_INPUT {
        string raw_address "Single-line address string"
        int row_index "Position in batch/CSV"
    }
    
    PARSED_ADDRESS {
        string street "Street address component"
        string city "City name"
        string state "State abbreviation"
        string zip "ZIP code (5 or 9 digit)"
    }
    
    VALIDATED_ADDRESS {
        string street "Validated street"
        string city "Validated city"
        string state "Validated state code"
        string zip "Validated ZIP"
        boolean valid "Validation status"
        array errors "Validation errors"
    }
    
    NORMALIZED_ADDRESS {
        string street_normalized "Standardized street"
        string city_normalized "Title case city"
        string state_normalized "Uppercase state"
        string zip5 "5-digit ZIP"
        string zip4 "4-digit extension"
    }
    
    GEOCODED_ADDRESS {
        float latitude "Geographic latitude"
        float longitude "Geographic longitude"
        string provider "Geocoding provider used"
        float confidence "Match confidence score"
    }
```

#### 6.2.3.2 Request/Response Data Structures

**Single Address Request Structure:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `address` | string | Yes | Single-line address string |

**Single Address Response Structure:**

| Field | Type | Description |
|-------|------|-------------|
| `input` | string | Original input address |
| `parsed` | object | Parsed address components |
| `normalized` | object | Normalized address data |
| `geocoded` | object | Latitude, longitude, provider, confidence |
| `valid` | boolean | Overall processing success |
| `errors` | array | List of error objects (if any) |

**Batch Response Structure:**

| Field | Type | Description |
|-------|------|-------------|
| `total` | integer | Total addresses submitted |
| `successful` | integer | Successfully processed count |
| `failed` | integer | Failed processing count |
| `results` | array | Array of individual results |

#### 6.2.3.3 Error Data Structure

| Field | Type | Description |
|-------|------|-------------|
| `type` | string | Error classification code |
| `stage` | string | Processing stage where error occurred |
| `message` | string | Human-readable error description |
| `row_index` | integer | Position in batch (if applicable) |
| `raw_value` | string | Original value that caused error |

**Error Type Classification:**

| Error Type | Stage | Description |
|------------|-------|-------------|
| `parse_error` | Parsing | Unable to extract address components |
| `invalid_state` | Validation | Unrecognized state abbreviation |
| `invalid_zip` | Validation | Malformed ZIP code format |
| `missing_component` | Validation | Required address component absent |
| `normalization_error` | Normalization | Unable to standardize value |
| `geocoding_error` | Geocoding | Provider failure after fallback |
| `geocoding_no_match` | Geocoding | No coordinates found for address |

---

### 6.2.4 Data Flow Architecture

#### 6.2.4.1 Address Transformation Pipeline

The data transformation follows a sequential pipeline pattern with no persistence points:

```mermaid
flowchart TB
    subgraph InputStage["Input Stage"]
        RAW["Raw Input<br/>'3505 Wittmer Rd, MANSFIELD, OH, 44903-9722'"]
    end
    
    subgraph ParseStage["Parse Stage"]
        PARSED["Parsed Object<br/>{street: '3505 Wittmer Rd',<br/>city: 'MANSFIELD',<br/>state: 'OH',<br/>zip: '44903-9722'}"]
    end
    
    subgraph ValidateStage["Validate Stage"]
        VALID["Validated Object<br/>{...parsed,<br/>valid: true,<br/>errors: []}"]
    end
    
    subgraph NormalizeStage["Normalize Stage"]
        NORM["Normalized Object<br/>{street_norm: '3505 Wittmer Rd',<br/>city_norm: 'Mansfield',<br/>state_norm: 'OH',<br/>zip5: '44903', zip4: '9722'}"]
    end
    
    subgraph GeocodeStage["Geocode Stage"]
        GEO["Geocoded Object<br/>{...normalized,<br/>latitude: 40.7589,<br/>longitude: -82.5456,<br/>confidence: 0.95}"]
    end
    
    RAW --> PARSED
    PARSED --> VALID
    VALID --> NORM
    NORM --> GEO
```

#### 6.2.4.2 Data Persistence Points Analysis

The following diagram illustrates where traditional systems would persist data, contrasted with this system's stateless approach:

```mermaid
flowchart TB
    subgraph Memory["In-Memory (Request Scope)"]
        REQ["Request Payload"]
        PROC["Processing State"]
        RESP["Response Buffer"]
    end
    
    subgraph Temporary["Temporary Storage"]
        CSV_TEMP["CSV Upload File<br/>/tmp/upload_*.csv"]
    end
    
    subgraph NotImplemented["Not Implemented (Phase 2)"]
        CACHE["Result Cache<br/>(C-002 - deferred)"]
        DB["Database<br/>(Phase 2)"]
        SESSION["Session Store<br/>(C-001 - not needed)"]
    end
    
    REQ --> PROC
    PROC --> RESP
    CSV_TEMP -->|"Read & Delete"| PROC
    
    PROC -.->|"Future: Cache results"| CACHE
    PROC -.->|"Future: Persist records"| DB
```

---

### 6.2.5 Processing Characteristics

#### 6.2.5.1 Stateless Operation Model

| Characteristic | Implementation | Architectural Benefit |
|----------------|----------------|----------------------|
| Request Independence | Each request processed without reference to previous requests | Horizontal scalability |
| No Session Affinity | Any service instance can handle any request | Load balancer simplicity |
| No Shared State | No inter-process data coordination required | Zero coordination overhead |
| Immediate Disposal | All request data garbage collected after response | Predictable memory usage |

#### 6.2.5.2 Request Processing Flow

```mermaid
sequenceDiagram
    participant Client
    participant Flask as Flask App
    participant Parser
    participant Validator
    participant Normalizer
    participant Geocoder
    participant Provider as External Provider
    
    Client->>Flask: POST /api/address
    Note over Flask: Allocate request memory
    
    Flask->>Parser: parse(address_string)
    Note over Parser: In-memory processing
    Parser-->>Flask: parsed_components
    
    Flask->>Validator: validate(parsed)
    Note over Validator: In-memory validation
    Validator-->>Flask: validated_data
    
    Flask->>Normalizer: normalize(validated)
    Note over Normalizer: In-memory normalization
    Normalizer-->>Flask: normalized_data
    
    Flask->>Geocoder: geocode(normalized)
    Geocoder->>Provider: HTTP GET
    Note over Provider: External API call
    Provider-->>Geocoder: coordinates
    Note over Geocoder: No result caching (C-002)
    Geocoder-->>Flask: geocoded_result
    
    Flask-->>Client: JSON response
    Note over Flask: Release all request memory
```

---

### 6.2.6 Phase 2 Database Considerations

While database implementation is deferred to Phase 2, this section documents the candidate technologies and preliminary design considerations for future reference.

#### 6.2.6.1 Candidate Storage Technologies

| Component | Candidate Technologies | Evaluation Criteria |
|-----------|----------------------|---------------------|
| **Primary Database** | MongoDB, PostgreSQL | Address record persistence, query patterns |
| **Cache Layer** | Redis | Geocoding result caching, TTL support |
| **Session Store** | Redis | Authentication state (if added in Phase 2) |

#### 6.2.6.2 Preliminary Schema Considerations

**Address Record Entity (Future):**

| Attribute | Type | Purpose |
|-----------|------|---------|
| `id` | UUID | Primary key |
| `raw_input` | String | Original address string |
| `street` | String | Parsed street component |
| `city` | String | Parsed city |
| `state` | String | State abbreviation |
| `zip5` | String | 5-digit ZIP |
| `zip4` | String | ZIP+4 extension |
| `latitude` | Float | Geocoded latitude |
| `longitude` | Float | Geocoded longitude |
| `provider` | String | Geocoding provider used |
| `confidence` | Float | Match confidence score |
| `created_at` | Timestamp | Record creation time |
| `processed_at` | Timestamp | Processing completion time |

#### 6.2.6.3 Future Indexing Strategy

| Index Type | Fields | Purpose |
|------------|--------|---------|
| Primary Key | `id` | Record lookup |
| Composite | `state`, `city` | Geographic queries |
| Single Column | `zip5` | ZIP code lookups |
| Geospatial | `latitude`, `longitude` | Proximity searches |
| Hash | `raw_input` | Duplicate detection |

#### 6.2.6.4 Future Caching Strategy

| Cache Type | Key Pattern | TTL | Purpose |
|------------|-------------|-----|---------|
| Geocoding Results | `geo:{normalized_address_hash}` | 24 hours | Reduce API calls |
| Validation Rules | `rules:state_codes` | On startup | Fast validation |
| Rate Limit Counters | `rate:{provider}:{minute}` | 1 minute | Provider protection |

---

### 6.2.7 Compliance Considerations

Even without persistent storage, certain compliance aspects apply to the in-memory data handling.

#### 6.2.7.1 Data Retention

| Data Category | Retention Period | Implementation |
|---------------|------------------|----------------|
| Request payloads | Request duration only | Garbage collected |
| Processing results | Request duration only | Garbage collected |
| Error details | Request duration only | Garbage collected |
| Uploaded files | Processing duration only | Explicitly deleted |
| Application logs | Configurable (external) | Log aggregation system |

#### 6.2.7.2 Privacy Controls

| Control | Implementation | Purpose |
|---------|----------------|---------|
| PII Redaction in Logs | Full addresses not logged in production | Privacy protection |
| Request ID Correlation | UUID-based tracking without PII | Debugging without exposure |
| Temporary File Cleanup | Guaranteed deletion after processing | Data minimization |
| No Data Persistence | All address data discarded after response | Privacy by design |

#### 6.2.7.3 Audit Mechanisms

| Audit Aspect | Implementation | Details |
|--------------|----------------|---------|
| Request Logging | Structured JSON logs | Timestamp, endpoint, status, duration |
| Error Logging | Error classification with context | Error type, stage, request ID |
| Processing Metrics | Prometheus-format metrics | Success rates, latencies |
| Security Events | Log security-relevant events | Invalid requests, size violations |

**Note:** Audit data is emitted to external logging/monitoring systems; the application itself maintains no persistent audit trail.

#### 6.2.7.4 Access Controls

| Access Type | Control Mechanism | Implementation |
|-------------|-------------------|----------------|
| API Access | No authentication (C-001) | Service designed for internal/trusted use |
| Provider API Keys | Environment variables | Injected at deployment, not stored |
| Infrastructure Access | Container orchestration | Kubernetes/ECS RBAC |
| Log Access | External system controls | Log aggregation system permissions |

---

### 6.2.8 Fault Tolerance and Recovery

Given the stateless architecture, fault tolerance focuses on service availability rather than data recovery.

#### 6.2.8.1 Recovery Strategy Comparison

| Scenario | Traditional Database Recovery | This System's Approach |
|----------|-------------------------------|------------------------|
| Service restart | Reconnect to database, replay transactions | Simply restart — no state to recover |
| Container failure | Database maintains data integrity | Orchestrator restarts, no data loss (none stored) |
| Request failure | Transaction rollback | Request terminates, client can retry |
| Provider failure | N/A | Automatic fallback to alternate provider |

#### 6.2.8.2 Disaster Recovery Procedures

| Scenario | Detection | Recovery Approach | RTO Target |
|----------|-----------|-------------------|------------|
| Container failure | Health check failure | Orchestrator restarts container | < 1 min |
| Node failure | Node health monitoring | Load balancer routes to healthy nodes | < 30s |
| Provider failure | HTTP error responses | Automatic fallback cascade | Immediate |
| Region failure | Cross-region monitoring | Redeploy to alternate region | < 15 min |

#### 6.2.8.3 Data Recovery Statement

**No data recovery procedures are required** for Phase 1 because:
- No persistent data exists in the application
- All address processing is request-scoped and ephemeral
- External logging/monitoring systems handle operational data
- Client applications are responsible for retrying failed requests

---

### 6.2.9 Performance Considerations

#### 6.2.9.1 Memory Management

| Aspect | Configuration | Purpose |
|--------|---------------|---------|
| Gunicorn max_requests | 1000 | Worker recycling for memory management |
| Gunicorn max_requests_jitter | 50 | Stagger worker restarts |
| Container memory limit | 512 MB | Prevent memory leaks from affecting host |
| Response streaming | Large batch responses | Lower peak memory footprint |

#### 6.2.9.2 Processing Optimization

| Optimization | Implementation | Impact |
|--------------|----------------|--------|
| Compiled regex patterns | Pre-compile at startup | 10-20% faster validation |
| Pre-loaded state list | Load U.S. state codes once | Eliminate repeated I/O |
| Connection keep-alive | Reuse HTTP connections | Reduced connection overhead |
| In-place transformations | Minimize object creation | Lower GC pressure |

#### 6.2.9.3 Performance Time Budget

| Stage | Target Duration | Notes |
|-------|-----------------|-------|
| Request Reception | < 10ms | Keep-alive connections |
| Parsing | < 50ms | Compiled regex patterns |
| Validation | < 20ms | Pre-loaded state list |
| Normalization | < 10ms | In-place string mutations |
| Geocoding | < 400ms | External API call (bottleneck) |
| Response Formation | < 10ms | Efficient JSON serialization |
| **Total** | **< 500ms** | Single address target |

```mermaid
gantt
    title Single Address Request Time Budget (500ms Target)
    dateFormat X
    axisFormat %L ms
    
    section Request
    Reception and Validation    :0, 10
    
    section Pipeline
    Parsing                     :10, 60
    Validation                  :60, 80
    Normalization               :80, 90
    
    section External
    Geocoding API Call          :90, 490
    
    section Response
    Response Formation          :490, 500
```

---

### 6.2.10 Summary

#### 6.2.10.1 Key Takeaways

| Aspect | Phase 1 Status | Future Consideration |
|--------|----------------|---------------------|
| **Database** | Not implemented | MongoDB or PostgreSQL in Phase 2 |
| **Caching** | Not implemented (C-002) | Redis for geocoding results in Phase 2 |
| **Session Storage** | Not needed (C-001) | Redis if authentication added |
| **Data Persistence** | In-memory only | Persistent address records in Phase 2 |
| **File Storage** | Temporary only | Potential batch result storage |

#### 6.2.10.2 Trade-offs Acknowledged

| Benefit | Trade-off |
|---------|-----------|
| Operational simplicity | No result caching — repeated geocoding API calls |
| Reduced infrastructure | No historical processing data available |
| Faster time-to-market | Cannot support address history features |
| Simple scaling | No optimization via cached results |
| Privacy by design | No audit trail within application |

#### 6.2.10.3 Decision Rationale

The stateless, database-free architecture was chosen because:

1. **Phase 1 Scope Focus** — Core address processing functionality is prioritized over persistence
2. **Scalability** — Horizontal scaling enabled without state synchronization complexity
3. **Operational Simplicity** — No database administration, backup, or recovery procedures
4. **Deployment Agility** — Rolling deployments without session migration concerns
5. **Resource Efficiency** — No persistent storage costs or management overhead

---

### 6.2.11 References

#### Technical Specification Sections

- `1.2 System Overview` — System context confirming greenfield Flask development
- `1.3 Scope` — Out-of-scope declaration for persistent storage, caching, and authentication
- `3.5 Databases & Storage` — Explicit Phase 1 exclusion of databases and data handling strategy
- `4.4 DATA FLOW ARCHITECTURE` — Data transformation pipeline and persistence points
- `5.3 TECHNICAL DECISIONS` — Stateless in-memory processing decision and rationale
- `5.4 CROSS-CUTTING CONCERNS` — Logging, monitoring, and disaster recovery approach
- `5.5 ASSUMPTIONS AND CONSTRAINTS` — Architectural constraints C-001 (no auth) and C-002 (no cache)
- `6.1 Core Services Architecture` — Stateless microservice design and component boundaries

#### Source Files Referenced (Planned Implementation)

- `app/api/routes.py` — Request handling with no database interaction
- `app/api/schemas.py` — Request/response validation schemas (in-memory)
- `app/services/parser.py` — Address parsing logic (in-memory processing)
- `app/services/validator.py` — Address validation rules (in-memory)
- `app/services/normalizer.py` — Data normalization (in-memory)
- `app/services/geocoder.py` — Geocoding interface (no result caching)
- `app/utils/csv_handler.py` — Temporary file handling with cleanup
- `app/utils/error_handler.py` — Error data structure definitions

#### Sample Data Files

- `geoaddress-50-csv.csv` — Sample address data file (50 Ohio addresses) defining input format specifications

## 6.3 Integration Architecture

### 6.3.1 Overview and Applicability

The Address Geocoding Service requires integration with external systems, specifically multiple geocoding provider APIs (US Census, Nominatim, Google Maps, SmartyStreets) and exposes RESTful API endpoints for client applications. This section documents the integration architecture including API design, message processing patterns, external system interfaces, and resilience mechanisms.

#### 6.3.1.1 Integration Points Summary

The system implements two primary integration directions:

| Integration Direction | Type | Protocol | Purpose |
|-----------------------|------|----------|---------|
| Inbound | Client-facing REST API | HTTP/HTTPS | Accept address processing requests |
| Outbound | Geocoding Provider APIs | HTTPS | Convert addresses to coordinates |

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        WEB["Web Applications"]
        MOB["Mobile Applications"]
        INT["Internal Systems"]
    end
    
    subgraph Service["Address Geocoding Service"]
        subgraph InboundAPI["Inbound API Layer"]
            ROUTES["Flask Routes<br/>REST Endpoints"]
            SCHEMA["Schema Validation"]
        end
        
        subgraph Core["Processing Core"]
            PIPELINE["Processing Pipeline<br/>Parse → Validate → Normalize → Geocode"]
        end
        
        subgraph OutboundAPI["Outbound Integration Layer"]
            ADAPTER["Provider Adapter<br/>Pluggable Interface"]
        end
    end
    
    subgraph Providers["External Geocoding Providers"]
        CENSUS["US Census API"]
        NOM["Nominatim API"]
        GOOGLE["Google Maps API"]
        SMARTY["SmartyStreets API"]
    end
    
    WEB --> ROUTES
    MOB --> ROUTES
    INT --> ROUTES
    
    ROUTES --> SCHEMA
    SCHEMA --> PIPELINE
    PIPELINE --> ADAPTER
    
    ADAPTER --> CENSUS
    ADAPTER --> NOM
    ADAPTER --> GOOGLE
    ADAPTER --> SMARTY
```

---

### 6.3.2 API Design

#### 6.3.2.1 Protocol Specifications

#### Inbound API Protocol Stack

| Layer | Specification | Implementation |
|-------|---------------|----------------|
| Transport | HTTP/1.1, HTTPS (TLS 1.2+) | Nginx TLS termination |
| Application | REST | Flask 3.1.x |
| Data Format | JSON | `application/json` |
| File Transfer | Multipart | `multipart/form-data` |

#### Outbound API Protocol Stack

| Layer | Specification | Implementation |
|-------|---------------|----------------|
| Transport | HTTPS (TLS 1.2+) | requests library |
| Application | REST | Provider-specific clients |
| Data Format | JSON | `application/json` |
| Client Library | geopy 2.4.x | Unified geocoding interface |

#### 6.3.2.2 API Endpoint Specifications

The service exposes a RESTful API boundary for client interaction through Flask routes defined in `app/api/routes.py`:

| Endpoint | Method | Content-Type | Description |
|----------|--------|--------------|-------------|
| `/api/address` | POST | application/json | Single address processing |
| `/api/addresses` | POST | application/json | Batch processing (≤1000) |
| `/api/upload` | POST | multipart/form-data | CSV file upload |
| `/health` | GET | N/A | Liveness probe |
| `/ready` | GET | N/A | Readiness probe |

```mermaid
flowchart LR
    subgraph APIEndpoints["API Endpoint Architecture"]
        subgraph SingleOps["Single Operations"]
            SINGLE["/api/address<br/>POST<br/>JSON Payload"]
        end
        
        subgraph BatchOps["Batch Operations"]
            BATCH["/api/addresses<br/>POST<br/>JSON Array"]
            UPLOAD["/api/upload<br/>POST<br/>CSV File"]
        end
        
        subgraph Health["Health Endpoints"]
            LIVE["/health<br/>GET<br/>Liveness"]
            READY["/ready<br/>GET<br/>Readiness"]
        end
    end
    
    subgraph Pipeline["Processing Pipeline"]
        PARSE["Parse"]
        VALID["Validate"]
        NORM["Normalize"]
        GEO["Geocode"]
    end
    
    SINGLE --> PARSE
    BATCH --> PARSE
    UPLOAD --> PARSE
    
    PARSE --> VALID
    VALID --> NORM
    NORM --> GEO
```

#### 6.3.2.3 Authentication Methods

#### Inbound Client Authentication

Per constraint C-001, no client authentication is required for API access. Security focuses on input validation and transport security rather than identity verification.

| Security Control | Implementation | Location |
|------------------|----------------|----------|
| Transport Security | TLS termination | Nginx |
| Input Validation | Schema validation | `app/api/schemas.py` |
| Payload Limits | Size restrictions | `app/api/routes.py` |

#### Outbound Provider Authentication

External geocoding providers require varying authentication mechanisms managed through environment variables:

| Provider | Auth Method | Credentials |
|----------|-------------|-------------|
| US Census | None | N/A |
| Nominatim | User-Agent header | Application identifier |
| Google Maps | API Key | `GOOGLE_MAPS_API_KEY` |
| SmartyStreets | Auth ID + Token | `SMARTYSTREETS_AUTH_ID`, `SMARTYSTREETS_AUTH_TOKEN` |

#### 6.3.2.4 Authorization Framework

The system implements a minimal authorization model consistent with its single-purpose design:

| Aspect | Inbound (Clients) | Outbound (Providers) |
|--------|-------------------|---------------------|
| Authorization Model | Open access (C-001) | API key-based |
| Credential Storage | N/A | Environment variables |
| Permission Scope | Full API access | Provider-specific quotas |
| Audit Logging | Request logging | API call logging |

#### 6.3.2.5 Rate Limiting Strategy

#### External Provider Rate Limits

| Provider | Rate Limit | Handling Strategy |
|----------|------------|-------------------|
| US Census | Moderate | Direct calls with retry |
| Nominatim | 1 req/sec | User-Agent compliance |
| Google Maps | High (quota-based) | API key quota management |
| SmartyStreets | High (quota-based) | API key quota management |

#### Internal Request Limits

| Limit Type | Value | Enforcement Point |
|------------|-------|-------------------|
| Batch size | 1000 addresses | `app/api/routes.py` |
| CSV row limit | 1000 rows | `app/utils/csv_handler.py` |
| Request timeout | 30 seconds | Gunicorn configuration |
| Payload size | Configurable | Flask configuration |

#### 6.3.2.6 Versioning Approach

The current implementation (Phase 1) does not implement explicit API versioning. The RESTful endpoint paths serve as implicit versioning:

| Approach | Implementation | Future Consideration |
|----------|----------------|---------------------|
| URI Path | `/api/address` | `/api/v2/address` |
| Response Format | JSON-only (C-003) | Content negotiation |
| Backward Compatibility | N/A (initial release) | Deprecation headers |

#### 6.3.2.7 Documentation Standards

API responses follow consistent JSON formatting standards:

| Standard | Implementation |
|----------|----------------|
| Response Format | JSON-only (C-003) |
| Error Schema | Structured error objects |
| Success Schema | Normalized address + coordinates |
| Health Responses | Simple status indicators |

---

### 6.3.3 Message Processing

#### 6.3.3.1 Processing Pattern Classification

The Address Geocoding Service implements a **Synchronous Request-Response** pattern with **Sequential Pipeline Processing**. No asynchronous message queues or event streaming systems are employed in the current architecture.

| Pattern | Applicability | Implementation |
|---------|---------------|----------------|
| Request-Response | ✓ Implemented | All API endpoints |
| Event Streaming | ✗ Not applicable | No event bus |
| Message Queues | ✗ Not applicable | Stateless design |
| Pub/Sub | ✗ Not applicable | Single service |

#### 6.3.3.2 Sequential Pipeline Processing

Address data flows through discrete transformation stages within each request:

```mermaid
flowchart LR
    subgraph Input["Input Stage"]
        RAW["Raw Address<br/>'3505 Wittmer Rd,<br/>MANSFIELD, OH, 44903'"]
    end
    
    subgraph Parse["Parse (F-004)"]
        PARSED["Parsed Components<br/>{street, city,<br/>state, zip}"]
    end
    
    subgraph Validate["Validate (F-005)"]
        VALIDATED["Validated<br/>{valid: true,<br/>errors: []}"]
    end
    
    subgraph Normalize["Normalize (F-006)"]
        NORMALIZED["Normalized<br/>{street_norm,<br/>city_norm, ...}"]
    end
    
    subgraph Geocode["Geocode (F-007)"]
        GEOCODED["Geocoded<br/>{lat, lng,<br/>confidence}"]
    end
    
    RAW --> PARSED
    PARSED --> VALIDATED
    VALIDATED --> NORMALIZED
    NORMALIZED --> GEOCODED
```

| Stage | Component | Input | Output |
|-------|-----------|-------|--------|
| Parse | `app/services/parser.py` | Address string | Parsed components |
| Validate | `app/services/validator.py` | Parsed components | Validation result |
| Normalize | `app/services/normalizer.py` | Validated data | Normalized address |
| Geocode | `app/services/geocoder.py` | Normalized address | Coordinates |

#### 6.3.3.3 Batch Processing Architecture

Batch operations process multiple addresses sequentially within a single request scope:

```mermaid
stateDiagram-v2
    [*] --> BatchReceived: Batch request arrives
    
    BatchReceived --> SizeValidation: Valid request format
    BatchReceived --> BatchRejected: Invalid format
    
    SizeValidation --> BatchInitialized: Size ≤ 1000
    SizeValidation --> BatchRejected: Size > 1000
    
    BatchInitialized --> ProcessingItem: Start iteration
    
    ProcessingItem --> ItemSuccess: Address processed
    ProcessingItem --> ItemFailed: Processing error
    
    ItemSuccess --> CheckMore: Add to results array
    ItemFailed --> CheckMore: Add to errors array
    
    CheckMore --> ProcessingItem: More items remain
    CheckMore --> Aggregating: No more items
    
    Aggregating --> BatchCompleted: Compute statistics
    
    BatchCompleted --> [*]
    BatchRejected --> [*]
```

#### Batch Processing Targets

| Batch Size | Target Duration | Per-Address Budget |
|------------|-----------------|-------------------|
| 1 address | < 500ms | 500ms |
| 10 addresses | < 6s | 600ms |
| 50 addresses | < 30s | 600ms |
| 100 addresses | < 60s | 600ms |
| 1000 addresses | < 10 min | 600ms |

#### 6.3.3.4 Error Handling Strategy

The error handling system implemented in `app/utils/error_handler.py` provides consistent error classification and reporting across all processing stages:

```mermaid
flowchart TB
    subgraph ErrorSources["Error Sources"]
        E_PARSE["Parse Error<br/>parser.py"]
        E_VALID["Validation Error<br/>validator.py"]
        E_NORM["Normalization Error<br/>normalizer.py"]
        E_GEO["Geocoding Error<br/>geocoder.py"]
    end
    
    subgraph ErrorHandler["Error Handler (F-008)"]
        CLASSIFY["Classify Error"]
        ENRICH["Enrich Context"]
        FORMAT["Format Response"]
    end
    
    subgraph ErrorTypes["Error Classifications"]
        T_PARSE["parse_error"]
        T_STATE["invalid_state"]
        T_ZIP["invalid_zip"]
        T_MISSING["missing_component"]
        T_GEO["geocoding_error"]
        T_NOMATCH["geocoding_no_match"]
    end
    
    E_PARSE --> CLASSIFY
    E_VALID --> CLASSIFY
    E_NORM --> CLASSIFY
    E_GEO --> CLASSIFY
    
    CLASSIFY --> T_PARSE
    CLASSIFY --> T_STATE
    CLASSIFY --> T_ZIP
    CLASSIFY --> T_MISSING
    CLASSIFY --> T_GEO
    CLASSIFY --> T_NOMATCH
    
    T_PARSE --> ENRICH
    T_STATE --> ENRICH
    T_ZIP --> ENRICH
    T_MISSING --> ENRICH
    T_GEO --> ENRICH
    T_NOMATCH --> ENRICH
    
    ENRICH --> FORMAT
```

#### Error Classification Matrix

| Error Type | Stage | Description |
|------------|-------|-------------|
| `parse_error` | Parsing | Unable to extract components |
| `invalid_state` | Validation | Unrecognized state code |
| `invalid_zip` | Validation | Malformed ZIP code |
| `missing_component` | Validation | Required field absent |
| `normalization_error` | Normalization | Unable to normalize value |
| `geocoding_error` | Geocoding | Provider API failure |
| `geocoding_no_match` | Geocoding | Address not found |

#### HTTP Response Code Mapping

| HTTP Status | Condition |
|-------------|-----------|
| 200 OK | Request processed (success or domain error) |
| 400 Bad Request | Invalid request format |
| 413 Payload Too Large | Batch size exceeds limit |
| 415 Unsupported Media Type | Invalid content type |
| 500 Internal Server Error | Unexpected server failure |

---

### 6.3.4 External Systems Integration

#### 6.3.4.1 Geocoding Provider Architecture

The system implements a **pluggable provider interface** pattern through `app/services/geocoder.py`, enabling vendor flexibility and fault tolerance:

```mermaid
flowchart TB
    subgraph Application["Address Geocoding Service"]
        GEOCODER["Geocoding Interface<br/>geocoder.py"]
        ADAPTER["Provider Adapter"]
    end
    
    subgraph Providers["External Geocoding Providers"]
        CENSUS["US Census<br/>Government Free"]
        NOM["Nominatim<br/>OpenStreetMap Free"]
        GOOGLE["Google Maps<br/>Commercial"]
        SMARTY["SmartyStreets<br/>USPS Data"]
    end
    
    GEOCODER --> ADAPTER
    ADAPTER --> CENSUS
    ADAPTER --> NOM
    ADAPTER --> GOOGLE
    ADAPTER --> SMARTY
```

#### Provider Configuration Matrix

| Provider | API Key | Rate Limit | Timeout | Retries | Cost |
|----------|---------|------------|---------|---------|------|
| US Census | No | Moderate | 10s | 1 | Free |
| Nominatim | No* | 1 req/sec | 10s | 1 | Free |
| Google Maps | Yes | High | 5s | 2 | Paid |
| SmartyStreets | Yes | High | 5s | 2 | Paid |

*Nominatim requires User-Agent header identification

#### 6.3.4.2 Provider Fallback Strategy

The recommended fallback sequence prioritizes free government and open-source services before commercial providers:

```mermaid
sequenceDiagram
    participant Geocoder as Geocoder Service
    participant Census as US Census API
    participant Nominatim as Nominatim API
    participant Google as Google Maps API
    
    Geocoder->>Census: 1. Request coordinates
    
    alt Census Success
        Census-->>Geocoder: Return coordinates
    else Census Failure
        Census-->>Geocoder: Error/No match
        Geocoder->>Nominatim: 2. Fallback request
        
        alt Nominatim Success
            Nominatim-->>Geocoder: Return coordinates
        else Nominatim Failure
            Nominatim-->>Geocoder: Error/No match
            Geocoder->>Google: 3. Final fallback
            
            alt Google Success
                Google-->>Geocoder: Return coordinates
            else All Providers Failed
                Google-->>Geocoder: Error
                Note over Geocoder: Return geocoding_error
            end
        end
    end
```

#### Fallback Decision Criteria

| Failure Type | Action | Next Step |
|--------------|--------|-----------|
| Connection timeout | Log warning | Try next provider |
| HTTP 5xx error | Retry with backoff | If exhausted, try next |
| HTTP 429 (rate limit) | Wait and retry | If persistent, try next |
| HTTP 4xx error | Log error | Try next provider |
| No match found | Return result | Do not cascade |
| All providers fail | Return error | Terminate geocoding |

#### 6.3.4.3 Provider Environment Configuration

| Variable | Provider | Purpose |
|----------|----------|---------|
| `GEOCODING_PROVIDER` | All | Provider selection mode |
| `GOOGLE_MAPS_API_KEY` | Google Maps | API authentication |
| `SMARTYSTREETS_AUTH_ID` | SmartyStreets | Auth identifier |
| `SMARTYSTREETS_AUTH_TOKEN` | SmartyStreets | Auth token |

Valid values for `GEOCODING_PROVIDER`:
- `census` - US Census Geocoder only
- `nominatim` - Nominatim only
- `google` - Google Maps only
- `smartystreets` - SmartyStreets only
- `fallback` - Cascading fallback through all configured providers

#### 6.3.4.4 API Gateway Configuration

The production deployment stack provides TLS termination and request routing through Nginx:

```mermaid
flowchart LR
    subgraph Internet["Internet"]
        CLIENT["Client<br/>Applications"]
    end
    
    subgraph Gateway["API Gateway Layer"]
        NGINX["Nginx<br/>Reverse Proxy<br/>TLS Termination"]
    end
    
    subgraph Container["Docker Container"]
        GUNICORN["Gunicorn<br/>WSGI Server"]
        FLASK["Flask<br/>Application"]
    end
    
    subgraph External["External Services"]
        GEO["Geocoding<br/>Provider APIs"]
    end
    
    CLIENT --> NGINX
    NGINX --> GUNICORN
    GUNICORN --> FLASK
    FLASK --> GEO
```

#### Gateway Responsibilities

| Component | Responsibility |
|-----------|----------------|
| Nginx | TLS termination, load balancing, traffic distribution |
| Gunicorn | Process management, worker coordination |
| Flask | Request handling, business logic |

#### 6.3.4.5 External Service Contracts

#### Geocoding Response Contract

All providers return coordinates normalized to a common output schema:

| Field | Type | Description |
|-------|------|-------------|
| `latitude` | float | Geographic latitude |
| `longitude` | float | Geographic longitude |
| `provider` | string | Provider identifier |
| `confidence` | float | Match confidence (0.0-1.0) |
| `match_type` | string | Match precision level |

#### Integration Points Summary

| Integration Point | Type | Protocol | Auth |
|-------------------|------|----------|------|
| Geocoding Providers | Outbound REST | HTTPS | API Key/User-Agent |
| Client Applications | Inbound REST | HTTP/HTTPS | None (C-001) |
| Logging System | Internal | Structured JSON | None |

---

### 6.3.5 Retry and Resilience Patterns

#### 6.3.5.1 Retry Configuration

| Provider | Max Retries | Initial Backoff | Multiplier | Max Backoff |
|----------|-------------|-----------------|------------|-------------|
| US Census | 1 | 1s | 2x | 5s |
| Nominatim | 1 | 2s | 2x | 10s |
| Google Maps | 2 | 0.5s | 2x | 5s |
| SmartyStreets | 2 | 0.5s | 2x | 5s |

#### 6.3.5.2 Geocoding Error Handling Flow

```mermaid
flowchart TB
    START((Start)) --> CALL["Call geocoding<br/>provider API"]
    
    CALL --> CHECK{Response<br/>Status?}
    
    CHECK -->|Success 200| PARSE["Parse geocoding<br/>result"]
    CHECK -->|Rate Limited 429| RETRY_WAIT["Wait and<br/>retry"]
    CHECK -->|Server Error 5xx| CHECK_RETRY{Retry<br/>count < max?}
    CHECK -->|Client Error 4xx| CLIENT_ERROR["Log error"]
    CHECK -->|Timeout| CHECK_RETRY
    
    PARSE --> HAS_MATCH{Match<br/>Found?}
    HAS_MATCH -->|Yes| RETURN_SUCCESS["Return<br/>coordinates"]
    HAS_MATCH -->|No| RETURN_NOMATCH["Return<br/>geocoding_no_match"]
    
    CHECK_RETRY -->|Yes| BACKOFF["Exponential<br/>backoff"]
    CHECK_RETRY -->|No| PROVIDER_FAILED["Provider<br/>failed"]
    
    RETRY_WAIT --> CALL
    BACKOFF --> CALL
    
    PROVIDER_FAILED --> CHECK_FALLBACK{Fallback<br/>enabled?}
    CHECK_FALLBACK -->|Yes| TRY_NEXT["Try next<br/>provider"]
    CHECK_FALLBACK -->|No| RETURN_ERROR["Return<br/>geocoding_error"]
    
    CLIENT_ERROR --> CHECK_FALLBACK
    TRY_NEXT --> CALL
    
    RETURN_SUCCESS --> FINISH((End))
    RETURN_NOMATCH --> FINISH
    RETURN_ERROR --> FINISH
```

#### 6.3.5.3 Health Check Integration

| Endpoint | Purpose | Success Criteria |
|----------|---------|------------------|
| `/health` | Liveness probe | Flask responding |
| `/ready` | Readiness probe | Dependencies available |

#### Health Probe Configuration

| Parameter | Liveness | Readiness |
|-----------|----------|-----------|
| Initial Delay | 10s | 15s |
| Period | 15s | 10s |
| Timeout | 5s | 5s |
| Failure Threshold | 3 | 3 |

---

### 6.3.6 Security Integration

#### 6.3.6.1 Security Checkpoint Flow

```mermaid
flowchart TB
    START((Request<br/>Arrives)) --> TLS{TLS/HTTPS<br/>Enabled?}
    
    TLS -->|Production| NGINX["Nginx terminates<br/>TLS connection"]
    TLS -->|Development| DIRECT["Direct HTTP<br/>(localhost only)"]
    
    NGINX --> VALIDATE_CONTENT["Validate<br/>Content-Type"]
    DIRECT --> VALIDATE_CONTENT
    
    VALIDATE_CONTENT --> CHECK_SIZE{Payload<br/>Size OK?}
    CHECK_SIZE -->|No| ERR_413["413 Payload<br/>Too Large"]
    CHECK_SIZE -->|Yes| SANITIZE["Sanitize<br/>Input Data"]
    
    SANITIZE --> CHECK_INJECTION{Injection<br/>Detected?}
    CHECK_INJECTION -->|Yes| ERR_400["400 Bad<br/>Request"]
    CHECK_INJECTION -->|No| PROCESS["Process<br/>Request"]
    
    PROCESS --> CHECK_FILE{File<br/>Upload?}
    CHECK_FILE -->|Yes| VALIDATE_FILE["Validate file<br/>type (CSV only)"]
    CHECK_FILE -->|No| CONTINUE["Continue<br/>Processing"]
    
    VALIDATE_FILE --> FILE_OK{File Type<br/>Valid?}
    FILE_OK -->|No| ERR_415["415 Unsupported<br/>Media Type"]
    FILE_OK -->|Yes| CONTINUE
    
    CONTINUE --> FINISH((Pipeline))
    
    ERR_413 --> END((End))
    ERR_400 --> END
    ERR_415 --> END
```

#### 6.3.6.2 Security Checkpoint Matrix

| Checkpoint | Location | Check Type | Failure Response |
|------------|----------|------------|------------------|
| TLS Termination | Nginx | Transport security | Connection refused |
| Content-Type | `routes.py` | Header validation | 415 Unsupported Media Type |
| Payload Size | `routes.py` | Size limit | 413 Payload Too Large |
| Input Sanitization | `schemas.py` | Injection prevention | 400 Bad Request |
| File Type | `csv_handler.py` | MIME validation | 415 Unsupported Media Type |
| API Key Security | Environment | Credential management | N/A (server-side) |

---

### 6.3.7 Performance Budget

#### 6.3.7.1 Single Request Time Budget

| Stage | Target Duration | Component |
|-------|-----------------|-----------|
| Request Reception | < 10ms | Flask Routes |
| Parsing | < 50ms | `parser.py` |
| Validation | < 20ms | `validator.py` |
| Normalization | < 10ms | `normalizer.py` |
| Geocoding | < 400ms | `geocoder.py` + Provider |
| Response Formation | < 10ms | Routes |
| **Total** | **< 500ms** | Full pipeline |

```mermaid
gantt
    title Single Address Request Time Budget (500ms Target)
    dateFormat X
    axisFormat %L ms
    
    section Request
    Reception and Validation    :0, 10
    
    section Pipeline
    Parsing                     :10, 60
    Validation                  :60, 80
    Normalization               :80, 90
    
    section External
    Geocoding API Call          :90, 490
    
    section Response
    Response Formation          :490, 500
```

#### 6.3.7.2 Integration Performance Characteristics

| Aspect | Internal (Intra-Service) | External (Providers) |
|--------|--------------------------|---------------------|
| Protocol | Python method calls | HTTPS REST API |
| Latency | Microseconds | 100-500 milliseconds |
| Failure Handling | Exception propagation | Retry with fallback |
| Data Format | Python objects | JSON over HTTP |

---

### 6.3.8 References

#### Technical Specification Sections Referenced

- `2.1 Feature Catalog` — Feature definitions F-001 through F-008, integration requirements
- `2.6 Assumptions and Constraints` — System constraints C-001 through C-005
- `3.2 Frameworks & Libraries` — Flask 3.1.x, geopy, requests library specifications
- `3.4 Third-Party Services` — Geocoding provider details and API key management
- `4.1 HIGH-LEVEL SYSTEM WORKFLOW` — Request-response lifecycle and system boundaries
- `4.3 INTEGRATION WORKFLOWS` — Geocoding provider integration patterns and fallback sequences
- `4.4 DATA FLOW ARCHITECTURE` — Address data transformation pipeline
- `4.6 ERROR HANDLING WORKFLOWS` — Error classification and recovery strategies
- `4.10 SECURITY AND AUTHORIZATION CHECKPOINTS` — Security flow and checkpoint matrix
- `5.1 HIGH-LEVEL ARCHITECTURE` — System overview, architecture style, external integration points
- `5.2 COMPONENT DETAILS` — Component responsibilities and interaction diagrams
- `6.1 Core Services Architecture` — Service components, scalability, and resilience patterns

#### Source Files Referenced

- `app/api/routes.py` — Flask route definitions and REST endpoint handlers
- `app/api/schemas.py` — Request/response schema validation and input sanitization
- `app/services/parser.py` — Address parsing logic using usaddress library
- `app/services/validator.py` — Address component validation rules
- `app/services/normalizer.py` — Data normalization and standardization
- `app/services/geocoder.py` — Geocoding provider interface and fallback logic
- `app/utils/csv_handler.py` — RFC-4180 CSV file processing
- `app/utils/error_handler.py` — Structured error reporting and classification
- `gunicorn.conf.py` — Production WSGI server configuration

## 6.4 Security Architecture

### 6.4.1 Security Architecture Overview

#### 6.4.1.1 Security Scope Definition

The Address Geocoding Service operates under a **defense-in-depth security model** focused on transport security, input validation, and credential protection rather than identity-based access control. Per system constraint C-001, **no client authentication is required for API access**—the service is designed for internal/trusted network deployment. This architectural decision enables operational simplicity while maintaining appropriate security controls for the defined threat model.

| Security Domain | Phase 1 Status | Implementation Focus |
|----------------|----------------|---------------------|
| Authentication | Not Required (C-001) | Deferred to Phase 2 |
| Authorization | Open Access Model | API key auth for outbound only |
| Transport Security | Implemented | TLS 1.2+ via Nginx |
| Input Validation | Implemented | Multi-layer validation |
| Credential Protection | Implemented | Environment variable injection |
| Data Protection | Implemented | PII redaction, stateless design |

#### 6.4.1.2 Security Architecture Diagram

```mermaid
flowchart TB
    subgraph ExternalZone["External Zone (Untrusted)"]
        CLIENT["Client Applications"]
    end
    
    subgraph DMZ["DMZ / Edge Layer"]
        NGINX["Nginx Reverse Proxy<br/>TLS Termination<br/>TLS 1.2+"]
    end
    
    subgraph ApplicationZone["Application Zone (Trusted)"]
        subgraph SecurityLayer["Security Validation Layer"]
            CONTENT["Content-Type<br/>Validation"]
            SIZE["Payload Size<br/>Enforcement"]
            SANITIZE["Input<br/>Sanitization"]
            FILE["File Type<br/>Validation"]
        end
        
        subgraph ProcessingLayer["Processing Layer"]
            GUNICORN["Gunicorn<br/>WSGI Server"]
            FLASK["Flask<br/>Application"]
            PIPELINE["Processing<br/>Pipeline"]
        end
    end
    
    subgraph ExternalServices["External Services Zone"]
        CENSUS["US Census API<br/>(No Auth)"]
        NOM["Nominatim API<br/>(User-Agent)"]
        GOOGLE["Google Maps API<br/>(API Key)"]
        SMARTY["SmartyStreets API<br/>(Auth Token)"]
    end
    
    CLIENT -->|HTTPS| NGINX
    NGINX -->|HTTP| CONTENT
    CONTENT --> SIZE
    SIZE --> SANITIZE
    SANITIZE --> FILE
    FILE --> GUNICORN
    GUNICORN --> FLASK
    FLASK --> PIPELINE
    PIPELINE -->|HTTPS + Credentials| CENSUS
    PIPELINE -->|HTTPS + Credentials| NOM
    PIPELINE -->|HTTPS + Credentials| GOOGLE
    PIPELINE -->|HTTPS + Credentials| SMARTY
```

---

### 6.4.2 Authentication Framework

#### 6.4.2.1 Authentication Scope Statement

**Detailed client authentication architecture is not applicable for this system in Phase 1.**

Per constraint C-001 documented in Section 2.6.2, the Address Geocoding Service explicitly excludes client authentication requirements. The service is architected for deployment within trusted network boundaries where authentication is managed at the infrastructure level (network segmentation, VPN, or API gateway).

| Authentication Aspect | Phase 1 Status | Rationale |
|----------------------|----------------|-----------|
| Identity Management | Not Implemented | Internal/trusted use (Section 1.3.2) |
| Multi-factor Authentication | Not Implemented | No user accounts |
| Session Management | Not Implemented | Stateless design (C-001, C-002) |
| Token Handling | Not Implemented | No client tokens required |
| Password Policies | Not Implemented | No user credentials |

#### 6.4.2.2 Standard Security Practices (Phase 1)

In lieu of application-level authentication, the following standard security practices provide appropriate protection for the defined deployment model:

| Security Practice | Implementation | Responsible Component |
|-------------------|----------------|----------------------|
| Network Segmentation | Internal network deployment only | Infrastructure |
| TLS Encryption | All external traffic encrypted | Nginx |
| Request Validation | Schema-based input validation | `app/api/schemas.py` |
| Transport Security | TLS 1.2+ enforcement | Nginx configuration |

#### 6.4.2.3 External Provider Authentication

The service implements authentication for **outbound connections** to external geocoding providers. Authentication credentials are managed through environment variables per security requirement F-007-RQ-001:

```mermaid
flowchart LR
    subgraph Application["Application Layer"]
        GEOCODER["Geocoding Service<br/>geocoder.py"]
        ENV["Environment Variables<br/>.env / Container Config"]
    end
    
    subgraph Providers["External Providers"]
        CENSUS["US Census<br/>No Auth Required"]
        NOM["Nominatim<br/>User-Agent Header"]
        GOOGLE["Google Maps<br/>API Key"]
        SMARTY["SmartyStreets<br/>Auth ID + Token"]
    end
    
    ENV -->|Inject at Runtime| GEOCODER
    GEOCODER -->|No Credentials| CENSUS
    GEOCODER -->|User-Agent Header| NOM
    GEOCODER -->|API Key Query Param| GOOGLE
    GEOCODER -->|Auth Headers| SMARTY
```

| Provider | Authentication Method | Credential Source |
|----------|----------------------|-------------------|
| US Census | None | N/A |
| Nominatim | User-Agent Header | Application identifier string |
| Google Maps | API Key | `GOOGLE_MAPS_API_KEY` environment variable |
| SmartyStreets | Auth ID + Token | `SMARTYSTREETS_AUTH_ID`, `SMARTYSTREETS_AUTH_TOKEN` |

#### 6.4.2.4 Future Phase Authentication Considerations

Authentication and authorization capabilities are designated for Phase 2 implementation per Section 1.3.2:

| Future Capability | Phase | Dependency |
|-------------------|-------|------------|
| API Key Authentication | Phase 2 | Security requirements definition |
| OAuth 2.0 / JWT Support | Phase 2 | Identity provider selection |
| Session Management | Phase 2 | Redis session store |
| Role-Based Access Control | Phase 2 | Authorization matrix definition |

---

### 6.4.3 Authorization System

#### 6.4.3.1 Authorization Model Statement

**Detailed authorization architecture is not applicable for this system in Phase 1.**

The service implements an **open access model** consistent with constraint C-001. All authenticated network traffic (TLS-terminated at the edge) receives full access to all API endpoints without role-based restrictions.

#### 6.4.3.2 Authorization Framework Summary

| Authorization Aspect | Inbound (Clients) | Outbound (Providers) |
|---------------------|-------------------|---------------------|
| Authorization Model | Open access (C-001) | API key-based |
| Credential Storage | N/A | Environment variables |
| Permission Scope | Full API access | Provider-specific quotas |
| Audit Logging | Request logging | API call logging |

#### 6.4.3.3 Request Audit Logging

While authorization decisions are not enforced, the system implements comprehensive request logging for audit purposes. Per security requirements in F-008, all API requests are logged with correlation identifiers:

| Log Field | Description | Security Purpose |
|-----------|-------------|------------------|
| `timestamp` | ISO 8601 timestamp | Audit trail |
| `request_id` | UUID correlation ID | Request tracing without PII |
| `method` | HTTP method | Access pattern analysis |
| `endpoint` | Request path | Usage tracking |
| `status_code` | Response status | Error monitoring |
| `processing_time` | Request duration | Performance monitoring |

#### 6.4.3.4 Resource Access Matrix

| Endpoint | Method | Access Level | Payload Limit |
|----------|--------|--------------|---------------|
| `/api/address` | POST | Open | Single address JSON |
| `/api/addresses` | POST | Open | ≤1000 addresses JSON |
| `/api/upload` | POST | Open | CSV file (≤1000 rows) |
| `/health` | GET | Open | None |
| `/ready` | GET | Open | None |

---

### 6.4.4 Data Protection

#### 6.4.4.1 Transport Security Architecture

The system implements transport layer security through TLS termination at the Nginx reverse proxy layer:

```mermaid
flowchart LR
    subgraph Internet["Internet (Encrypted)"]
        CLIENT["Client<br/>Application"]
    end
    
    subgraph Edge["Edge Layer"]
        NGINX["Nginx<br/>TLS 1.2+<br/>Termination"]
    end
    
    subgraph Internal["Internal Network (Trusted)"]
        GUNICORN["Gunicorn<br/>Port 8000"]
        FLASK["Flask<br/>Application"]
    end
    
    CLIENT -->|"HTTPS<br/>TLS 1.2+"| NGINX
    NGINX -->|"HTTP<br/>(Internal Only)"| GUNICORN
    GUNICORN --> FLASK
```

| Environment | Transport Security | Implementation |
|-------------|-------------------|----------------|
| Production | TLS 1.2+ mandatory | Nginx terminates TLS connection |
| Development | HTTP permitted | Direct localhost access only |

#### TLS Configuration Requirements

| Parameter | Requirement | Rationale |
|-----------|-------------|-----------|
| Minimum TLS Version | TLS 1.2 | Industry standard minimum |
| Cipher Suites | Strong ciphers only | OWASP recommendations |
| Certificate Management | Valid CA-signed certificate | Trust chain verification |
| HSTS | Enabled (production) | Prevent protocol downgrade |

#### 6.4.4.2 Encryption Standards

| Data State | Encryption | Implementation |
|------------|------------|----------------|
| Data in Transit (External) | TLS 1.2+ | Nginx TLS termination |
| Data in Transit (Internal) | None (trusted network) | Internal network segmentation |
| Data at Rest | Not applicable | Stateless design (no persistence) |
| Credentials at Rest | Environment injection | Not stored in codebase |

#### 6.4.4.3 API Key Management

External geocoding provider credentials follow secure management practices:

| Security Control | Implementation |
|------------------|----------------|
| Storage Location | Environment variables only |
| Repository Exclusion | Never committed to source control |
| Deployment Injection | Container environment / secrets manager |
| Rotation Policy | Periodic rotation (configurable) |
| Access Logging | Provider API call logging |

**Environment Variable Configuration:**

| Variable | Provider | Security Practice |
|----------|----------|-------------------|
| `GOOGLE_MAPS_API_KEY` | Google Maps | Not committed to repository |
| `SMARTYSTREETS_AUTH_ID` | SmartyStreets | Injected at deployment |
| `SMARTYSTREETS_AUTH_TOKEN` | SmartyStreets | Rotated periodically |
| `GEOCODING_PROVIDER` | Provider selector | Configuration only (no secret) |

#### 6.4.4.4 PII Redaction and Data Masking

Per security requirements documented in F-008, address data (Personally Identifiable Information) is protected through logging controls:

| PII Protection Rule | Implementation | Component |
|--------------------|----------------|-----------|
| Full addresses not logged | Production logging excludes raw addresses | `error_handler.py` |
| Processing stage only | Log error type without raw data | Structured logging |
| Request ID correlation | Enable tracing without PII exposure | All components |
| Error context sanitization | Redact sensitive values from error details | `error_handler.py` |

**Structured Log Example (Compliant):**
```json
{
  "timestamp": "2024-01-15T10:30:00Z",
  "level": "ERROR",
  "component": "validator",
  "request_id": "550e8400-e29b-41d4-a716-446655440000",
  "message": "Validation failed: invalid_state",
  "context": {
    "stage": "validation",
    "error_type": "invalid_state",
    "row_index": 15
  }
}
```

#### 6.4.4.5 Stateless Data Handling

The service operates without persistent data storage (C-002), minimizing data exposure:

| Data Element | Storage Type | Lifetime | Retention |
|--------------|--------------|----------|-----------|
| Request payload | Memory | Request duration | Immediately cleared |
| Parsed components | Memory | Request duration | Immediately cleared |
| Validation results | Memory | Request duration | Immediately cleared |
| Geocoding results | Memory | Request duration | Not cached (C-002) |
| Uploaded CSV files | Temp filesystem | Until processed | Deleted after use |

---

### 6.4.5 Security Checkpoint Architecture

#### 6.4.5.1 Request Security Flow

```mermaid
flowchart TB
    START((Request<br/>Arrives)) --> TLS{TLS/HTTPS<br/>Enabled?}
    
    TLS -->|Production| NGINX["Nginx terminates<br/>TLS connection"]
    TLS -->|Development| DIRECT["Direct HTTP<br/>(localhost only)"]
    
    NGINX --> VALIDATE_CONTENT["Validate<br/>Content-Type"]
    DIRECT --> VALIDATE_CONTENT
    
    VALIDATE_CONTENT --> CHECK_SIZE{Payload<br/>Size OK?}
    CHECK_SIZE -->|No| ERR_413["413 Payload<br/>Too Large"]
    CHECK_SIZE -->|Yes| SANITIZE["Sanitize<br/>Input Data"]
    
    SANITIZE --> CHECK_INJECTION{SQL/Script<br/>Injection?}
    CHECK_INJECTION -->|Detected| ERR_400["400 Bad<br/>Request"]
    CHECK_INJECTION -->|Clean| PROCESS["Process<br/>Request"]
    
    PROCESS --> CHECK_FILE{File<br/>Upload?}
    CHECK_FILE -->|Yes| VALIDATE_FILE["Validate file<br/>type (CSV only)"]
    CHECK_FILE -->|No| CONTINUE["Continue<br/>Processing"]
    
    VALIDATE_FILE --> FILE_OK{File Type<br/>Valid?}
    FILE_OK -->|No| ERR_415["415 Unsupported<br/>Media Type"]
    FILE_OK -->|Yes| CONTINUE
    
    CONTINUE --> FINISH((Continue<br/>Pipeline))
    
    ERR_413 --> END((End))
    ERR_400 --> END
    ERR_415 --> END
```

#### 6.4.5.2 Security Checkpoint Matrix

| Checkpoint | Location | Check Type | Failure Response |
|------------|----------|------------|------------------|
| TLS Termination | Nginx | Transport security | Connection refused |
| Content-Type Validation | `app/api/routes.py` | Header validation | 415 Unsupported Media Type |
| Payload Size Enforcement | `app/api/routes.py` | Size limit | 413 Payload Too Large |
| Input Sanitization | `app/api/schemas.py` | Injection prevention | 400 Bad Request |
| File Type Validation | `app/utils/csv_handler.py` | MIME type validation | 415 Unsupported Media Type |
| API Key Security | Environment | Credential management | N/A (server-side) |

#### 6.4.5.3 Input Validation Controls

| Validation Type | Implementation | Target Component |
|-----------------|----------------|------------------|
| JSON Schema Validation | Request body structure | `schemas.py` |
| Content-Type Enforcement | `application/json` or `multipart/form-data` | `routes.py` |
| Payload Size Limits | Configurable maximum | Flask `MAX_CONTENT_LENGTH` |
| String Sanitization | Injection pattern detection | `schemas.py` |
| File Type Restriction | CSV MIME type only | `csv_handler.py` |
| Batch Size Limits | ≤1000 addresses | `routes.py` |

#### 6.4.5.4 HTTP Security Response Codes

| HTTP Status | Security Condition | Response Action |
|-------------|-------------------|-----------------|
| 200 OK | Request processed successfully | Return results |
| 400 Bad Request | Input validation failure / injection detected | Reject with error details |
| 413 Payload Too Large | Batch size or file size exceeded | Reject with limit info |
| 415 Unsupported Media Type | Invalid Content-Type or file type | Reject with accepted types |
| 500 Internal Server Error | Unexpected failure (no details exposed) | Generic error message |

---

### 6.4.6 Security Control Matrix

#### 6.4.6.1 Security Controls by Feature

| Feature | Security Concern | Control Type | Mitigation |
|---------|------------------|--------------|------------|
| F-001 (CSV Upload) | Malicious file upload | Preventive | File type validation, size limits |
| F-002 (Single API) | Input injection | Preventive | Input sanitization, schema validation |
| F-003 (Batch API) | Resource exhaustion | Preventive | Batch size limits (≤1000) |
| F-004 (Parsing) | Parser exploitation | Preventive | Validated input, library updates |
| F-005 (Validation) | Logic bypass | Detective | Comprehensive validation rules |
| F-006 (Normalization) | Data corruption | Preventive | Deterministic transformations |
| F-007 (Geocoding) | API key exposure | Preventive | Environment variables |
| F-008 (Error Reporting) | Sensitive data in logs | Preventive | PII redaction |

#### 6.4.6.2 Defense-in-Depth Layers

| Layer | Control Category | Implementation |
|-------|------------------|----------------|
| Network | Transport Security | TLS 1.2+ at edge |
| Application Entry | Input Validation | Content-Type, size limits |
| Data Processing | Input Sanitization | Schema validation, injection detection |
| File Handling | Type Restriction | CSV-only, MIME validation |
| External Integration | Credential Protection | Environment variable injection |
| Logging | Data Protection | PII redaction |

---

### 6.4.7 Dependency Security

#### 6.4.7.1 Security Vulnerability Management

| Security Concern | Mitigation Strategy | Implementation |
|------------------|---------------------|----------------|
| Known vulnerabilities | Regular dependency scanning | Dependabot or Snyk integration |
| Supply chain attacks | Package hash verification | `pip install --require-hashes` |
| Version drift | Lock file management | `pip-tools` or `poetry.lock` |
| License compliance | License audit | FOSSA or similar tooling |

#### 6.4.7.2 Critical Dependency Security Notes

| Dependency | Version | Security Consideration |
|------------|---------|----------------------|
| Gunicorn | ≥23.0.0 | CVE-2024-1135 security fix in 22.0.0+ |
| Flask | ≥3.1.0 | Per-request `max_content_length` for upload control |
| ItsDangerous | ≥2.2.0 | Cryptographic signing for secure serialization |
| MarkupSafe | ≥2.1.0 | Safe string handling, XSS prevention |
| requests | ≥2.31.0 | TLS certificate verification |

#### 6.4.7.3 Flask Security Features

Flask 3.1.x provides built-in security capabilities leveraged by the application:

| Feature | Security Benefit |
|---------|------------------|
| Per-request `max_content_length` | Prevents large file upload attacks |
| `MAX_FORM_MEMORY_SIZE` config | Memory protection against oversized form data |
| UTF-8 encoding default | Consistent text handling, prevents encoding attacks |
| ItsDangerous integration | Secure data serialization |
| MarkupSafe integration | XSS prevention in any rendered content |

---

### 6.4.8 Production Security Configuration

#### 6.4.8.1 Deployment Security Architecture

```mermaid
flowchart LR
    subgraph Internet["Internet"]
        CLIENT["Client<br/>Applications"]
    end
    
    subgraph LoadBalancer["Load Balancer / Edge"]
        NGINX["Nginx<br/>Reverse Proxy<br/>TLS Termination"]
    end
    
    subgraph Container["Docker Container"]
        GUNICORN["Gunicorn<br/>WSGI Server<br/>Multiple Workers"]
        FLASK["Flask<br/>Application"]
    end
    
    subgraph External["External Services"]
        GEO["Geocoding<br/>Provider APIs<br/>(HTTPS)"]
    end
    
    CLIENT -->|HTTPS| NGINX
    NGINX -->|HTTP Internal| GUNICORN
    GUNICORN --> FLASK
    FLASK -->|HTTPS| GEO
```

#### 6.4.8.2 Gunicorn Security Configuration

| Parameter | Value | Security Rationale |
|-----------|-------|-------------------|
| `bind` | `0.0.0.0:8000` | Internal port only (not exposed) |
| `workers` | `2 * cpu_count() + 1` | Resource isolation per worker |
| `worker_class` | `sync` | Predictable request handling |
| `timeout` | `30` | Prevent hung request resource exhaustion |
| `keepalive` | `2` | Limit connection persistence |

#### 6.4.8.3 Container Security Practices

| Practice | Implementation |
|----------|----------------|
| Base Image | `python:3.11-slim` (minimal attack surface) |
| Non-root User | Application runs as non-privileged user |
| Read-only Filesystem | Where possible, mount as read-only |
| Environment Secrets | Inject via container orchestration |
| Resource Limits | CPU and memory limits defined |

---

### 6.4.9 Compliance and Security Standards

#### 6.4.9.1 Security Standards Alignment

| Standard | Applicability | Phase 1 Status |
|----------|---------------|----------------|
| OWASP Top 10 | Input validation, injection prevention | Addressed |
| TLS Best Practices | Transport encryption | Implemented |
| Secure Coding Practices | Input sanitization, error handling | Implemented |
| Credential Management | API key protection | Implemented |

#### 6.4.9.2 OWASP Top 10 Mitigation Summary

| OWASP Category | Risk Level | Mitigation |
|----------------|------------|------------|
| A01: Broken Access Control | Low (no auth) | Open access model by design |
| A02: Cryptographic Failures | Low | TLS for transport, no data at rest |
| A03: Injection | Medium | Input sanitization, parameterized APIs |
| A04: Insecure Design | Low | Defense-in-depth architecture |
| A05: Security Misconfiguration | Medium | Environment-based configuration |
| A06: Vulnerable Components | Medium | Dependency scanning, version pinning |
| A07: Authentication Failures | N/A | Authentication not implemented |
| A08: Data Integrity Failures | Low | Schema validation, HTTPS for APIs |
| A09: Security Logging Failures | Low | Structured logging with correlation |
| A10: Server-Side Request Forgery | Low | Allowlisted geocoding providers only |

---

### 6.4.10 References

#### Technical Specification Sections Referenced

- `1.3 Scope` — In-scope and out-of-scope features, authentication exclusion rationale
- `2.4 Implementation Considerations` — Security implications by feature
- `2.6 Assumptions and Constraints` — C-001 (No authentication required) constraint definition
- `3.2 Frameworks & Libraries` — Flask security features, dependency security
- `3.3 Open Source Dependencies` — Dependency security considerations
- `3.4 Third-Party Services` — API key management practices
- `3.6 Development & Deployment` — Gunicorn configuration, production deployment
- `4.4 DATA FLOW ARCHITECTURE` — Data persistence points, stateless design
- `4.10 SECURITY AND AUTHORIZATION CHECKPOINTS` — Security flow diagrams, checkpoint matrix
- `5.3 TECHNICAL DECISIONS` — Architecture decisions including stateless design rationale
- `5.4 CROSS-CUTTING CONCERNS` — Security framework, PII redaction, logging strategy
- `6.3 Integration Architecture` — Authentication methods, security integration

#### Source Files Referenced

- `app/api/routes.py` — Content-Type validation, payload size enforcement
- `app/api/schemas.py` — Request schema validation, input sanitization
- `app/services/geocoder.py` — Provider authentication, API key usage
- `app/utils/csv_handler.py` — File type validation, MIME checking
- `app/utils/error_handler.py` — PII redaction, secure error formatting
- `gunicorn.conf.py` — Production WSGI server security configuration

## 6.5 Monitoring and Observability

### 6.5.1 Monitoring Architecture Overview

#### 6.5.1.1 Observability Scope Definition

The Address Geocoding Service implements a **targeted observability architecture** appropriate for a stateless, single-purpose microservice. Given the system's design as a sequential pipeline processor with no persistent data storage (constraints C-001 and C-002), the monitoring strategy focuses on request-level telemetry, health probing, and external dependency tracking rather than complex distributed tracing or state management monitoring.

| Observability Domain | Phase 1 Status | Implementation Focus |
|---------------------|----------------|---------------------|
| Health Monitoring | Implemented | Liveness and readiness probes |
| Structured Logging | Implemented | JSON-formatted request tracing |
| Metrics Collection | Specified | Prometheus-format export |
| Distributed Tracing | Future Phase | OpenTelemetry integration |
| Alerting Infrastructure | Basic | Container orchestration alerts |
| Dashboard Visualization | Deferred | Phase 2 Grafana implementation |

#### 6.5.1.2 Monitoring Architecture Diagram

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        CLIENT[("Client\nApplications")]
    end
    
    subgraph LoadBalancer["Edge Layer"]
        NGINX["Nginx\nReverse Proxy\nHealth Check Routing"]
    end
    
    subgraph ObservabilityLayer["Observability Layer"]
        subgraph HealthEndpoints["Health Check Endpoints"]
            LIVENESS["/health\nLiveness Probe"]
            READINESS["/ready\nReadiness Probe"]
        end
        
        subgraph LoggingSystem["Logging System"]
            STRUCTLOG["Structured JSON Logs\nRequest Correlation"]
            STDOUT["stdout/stderr\nContainer Logs"]
        end
        
        subgraph MetricsSystem["Metrics Collection"]
            REQUEST_METRICS["Request Metrics\nCount, Latency, Errors"]
            PROVIDER_METRICS["Provider Metrics\nSuccess Rate, Latency"]
            SYSTEM_METRICS["System Metrics\nCPU, Memory"]
        end
    end
    
    subgraph Application["Flask Application"]
        GUNICORN["Gunicorn\nWSGI Server"]
        FLASK["Flask App\nProcessing Pipeline"]
    end
    
    subgraph Orchestration["Container Orchestration"]
        ORCHESTRATOR["Kubernetes/ECS\nHealth Monitoring"]
        AUTOSCALE["Auto-Scaler\nMetric-Based Scaling"]
    end
    
    subgraph ExternalAPIs["External Geocoding APIs"]
        PROVIDERS["Census | Nominatim\nGoogle | SmartyStreets"]
    end
    
    CLIENT --> NGINX
    NGINX --> GUNICORN
    GUNICORN --> FLASK
    FLASK --> PROVIDERS
    
    ORCHESTRATOR --> LIVENESS
    ORCHESTRATOR --> READINESS
    ORCHESTRATOR --> AUTOSCALE
    
    FLASK --> STRUCTLOG
    STRUCTLOG --> STDOUT
    
    FLASK --> REQUEST_METRICS
    FLASK --> PROVIDER_METRICS
    GUNICORN --> SYSTEM_METRICS
```

#### 6.5.1.3 Observability Stack Components

| Component | Technology | Purpose | Status |
|-----------|------------|---------|--------|
| Application Logs | Structured JSON | Event recording and correlation | Implemented |
| Metrics Export | Prometheus format | Metric collection and aggregation | Specified |
| Distributed Tracing | OpenTelemetry | Request path tracing | Future Phase |
| Log Aggregation | Container stdout | Centralized log collection | Infrastructure |
| Health Probes | HTTP endpoints | Container orchestration | Implemented |

---

### 6.5.2 Health Check Architecture

#### 6.5.2.1 Health Endpoint Specifications

The service exposes dedicated health check endpoints designed for container orchestration and load balancer integration, as specified in Section 6.1.5.3 of the Core Services Architecture.

| Endpoint | Method | Purpose | Success Response | Failure Response |
|----------|--------|---------|------------------|------------------|
| `/health` | GET | Liveness check | 200 OK | 503 Service Unavailable |
| `/ready` | GET | Readiness check | 200 OK | 503 Service Unavailable |

#### Health Check Response Schema

```json
{
  "status": "healthy",
  "timestamp": "2024-01-15T10:30:00Z",
  "service": "address-geocoding-service",
  "version": "1.0.0"
}
```

#### 6.5.2.2 Health Probe Configuration

The following health probe configuration is recommended for Kubernetes or equivalent container orchestration platforms:

| Parameter | Liveness Probe | Readiness Probe |
|-----------|----------------|-----------------|
| Endpoint | `/health` | `/ready` |
| Initial Delay | 10 seconds | 15 seconds |
| Period | 15 seconds | 10 seconds |
| Timeout | 5 seconds | 5 seconds |
| Failure Threshold | 3 consecutive | 3 consecutive |
| Success Threshold | 1 | 1 |

#### 6.5.2.3 Health Check Flow Diagram

```mermaid
flowchart TB
    subgraph Orchestrator["Container Orchestrator"]
        LIVENESS_PROBE["Liveness Probe\nEvery 15s"]
        READINESS_PROBE["Readiness Probe\nEvery 10s"]
    end
    
    subgraph HealthChecks["Health Check Endpoints"]
        HEALTH_EP["/health Endpoint\nApp Running Check"]
        READY_EP["/ready Endpoint\nDependency Check"]
    end
    
    subgraph Application["Application State"]
        FLASK_RUNNING{{"Flask App\nResponding?"}}
        DEPS_AVAILABLE{{"Dependencies\nAvailable?"}}
    end
    
    subgraph Actions["Orchestrator Actions"]
        RESTART["Restart Container"]
        REMOVE_LB["Remove from\nLoad Balancer"]
        ADD_LB["Add to\nLoad Balancer"]
        CONTINUE["Continue\nNormal Operation"]
    end
    
    LIVENESS_PROBE --> HEALTH_EP
    READINESS_PROBE --> READY_EP
    
    HEALTH_EP --> FLASK_RUNNING
    READY_EP --> DEPS_AVAILABLE
    
    FLASK_RUNNING -->|"3 Failures"| RESTART
    FLASK_RUNNING -->|"Success"| CONTINUE
    
    DEPS_AVAILABLE -->|"3 Failures"| REMOVE_LB
    DEPS_AVAILABLE -->|"Success"| ADD_LB
```

#### 6.5.2.4 Health Check Implementation Details

| Check Type | Verification | Component |
|------------|--------------|-----------|
| Liveness | Flask application responds to HTTP | `app/api/routes.py` |
| Readiness | Service ready to accept requests | `app/api/routes.py` |
| Deep Health | External provider connectivity | Future enhancement |

---

### 6.5.3 Logging Architecture

#### 6.5.3.1 Structured Logging Strategy

All application logs utilize structured JSON format for machine parsing and log aggregation, as specified in Section 5.4.2. This approach enables efficient log analysis while maintaining PII compliance through data redaction.

| Log Field | Type | Description | Example |
|-----------|------|-------------|---------|
| `timestamp` | string | ISO 8601 timestamp | `2024-01-15T10:30:00Z` |
| `level` | string | Log severity level | `INFO`, `ERROR`, `WARNING` |
| `component` | string | Source component | `parser`, `validator`, `geocoder` |
| `request_id` | string | UUID correlation ID | `550e8400-e29b-41d4-a716-446655440000` |
| `message` | string | Human-readable message | Processing status description |
| `context` | object | Stage-specific metadata | Processing context data |

#### 6.5.3.2 Log Level Definitions

| Level | Usage | Example Scenarios |
|-------|-------|-------------------|
| DEBUG | Detailed debugging information | Component internal state, variable values |
| INFO | Normal operational events | Request received, processing complete |
| WARNING | Recoverable issues | Provider retry triggered, fallback invoked |
| ERROR | Processing failures | Geocoding error, validation failure |
| CRITICAL | System-level failures | Service startup failure, configuration error |

#### 6.5.3.3 Request Correlation Architecture

```mermaid
sequenceDiagram
    participant Client
    participant Routes as Flask Routes
    participant Parser
    participant Validator
    participant Normalizer
    participant Geocoder
    participant Logs as Log Collector
    
    Client->>Routes: POST /api/address
    Note over Routes: Generate request_id<br/>550e8400-...
    
    Routes->>Logs: {"request_id": "550e8400-...",<br/>"level": "INFO",<br/>"message": "Request received"}
    
    Routes->>Parser: parse(address, request_id)
    Parser->>Logs: {"request_id": "550e8400-...",<br/>"component": "parser",<br/>"message": "Parsing complete"}
    
    Parser-->>Routes: parsed_components
    
    Routes->>Validator: validate(data, request_id)
    Validator->>Logs: {"request_id": "550e8400-...",<br/>"component": "validator",<br/>"message": "Validation passed"}
    
    Validator-->>Routes: validated_data
    
    Routes->>Normalizer: normalize(data, request_id)
    Normalizer-->>Routes: normalized_data
    
    Routes->>Geocoder: geocode(data, request_id)
    Geocoder->>Logs: {"request_id": "550e8400-...",<br/>"component": "geocoder",<br/>"message": "Geocoding complete"}
    
    Geocoder-->>Routes: coordinates
    
    Routes->>Logs: {"request_id": "550e8400-...",<br/>"level": "INFO",<br/>"message": "Request completed"}
    
    Routes-->>Client: JSON Response
```

#### 6.5.3.4 PII Redaction Requirements

Per security requirements documented in F-008 and Section 6.4.4.4, address data (Personally Identifiable Information) must be protected in logs:

| PII Protection Rule | Implementation | Verification |
|---------------------|----------------|--------------|
| Full addresses not logged | Production logging excludes raw addresses | Log audit |
| Processing stage only | Log error type without raw data | Field validation |
| Request ID correlation | Enable tracing without PII exposure | ID-based lookup |
| Error context sanitization | Redact sensitive values from error details | Error handler |

#### Compliant Log Entry Example

```json
{
  "timestamp": "2024-01-15T10:30:00Z",
  "level": "ERROR",
  "component": "validator",
  "request_id": "550e8400-e29b-41d4-a716-446655440000",
  "message": "Validation failed: invalid_state",
  "context": {
    "stage": "validation",
    "error_type": "invalid_state",
    "row_index": 15
  }
}
```

#### 6.5.3.5 Audit Logging for Security Compliance

| Log Field | Description | Security Purpose |
|-----------|-------------|------------------|
| `timestamp` | ISO 8601 timestamp | Audit trail |
| `request_id` | UUID correlation ID | Request tracing without PII |
| `method` | HTTP method | Access pattern analysis |
| `endpoint` | Request path | Usage tracking |
| `status_code` | Response status | Error monitoring |
| `processing_time` | Request duration | Performance monitoring |

---

### 6.5.4 Metrics Collection Framework

#### 6.5.4.1 Metrics Categories

The service collects metrics across four primary categories to enable comprehensive performance monitoring, as specified in Section 5.4.1.

| Metric Category | Metrics | Purpose |
|-----------------|---------|---------|
| Request Metrics | Request count, latency, error rate | API performance tracking |
| Processing Metrics | Parse time, validation time, geocoding time | Pipeline performance analysis |
| Provider Metrics | Provider success rate, provider latency | External dependency health |
| System Metrics | Memory usage, CPU utilization | Resource monitoring |

#### 6.5.4.2 Request Metrics Definitions

| Metric Name | Type | Labels | Description |
|-------------|------|--------|-------------|
| `http_requests_total` | Counter | endpoint, method, status | Total HTTP requests |
| `http_request_duration_seconds` | Histogram | endpoint, method | Request latency distribution |
| `http_request_errors_total` | Counter | endpoint, error_type | Request error count |
| `batch_size` | Histogram | endpoint | Batch request size distribution |

#### 6.5.4.3 Processing Stage Metrics

| Metric Name | Type | Labels | Description |
|-------------|------|--------|-------------|
| `parse_duration_seconds` | Histogram | status | Address parsing time |
| `validation_duration_seconds` | Histogram | status | Validation processing time |
| `normalization_duration_seconds` | Histogram | status | Normalization processing time |
| `geocoding_duration_seconds` | Histogram | provider, status | Geocoding API call time |

#### 6.5.4.4 Provider Metrics Definitions

| Metric Name | Type | Labels | Description |
|-------------|------|--------|-------------|
| `provider_requests_total` | Counter | provider, status | Provider API calls |
| `provider_latency_seconds` | Histogram | provider | Provider response time |
| `provider_errors_total` | Counter | provider, error_type | Provider error count |
| `provider_fallback_total` | Counter | from_provider, to_provider | Fallback events |

#### 6.5.4.5 System Resource Metrics

| Metric Name | Type | Description |
|-------------|------|-------------|
| `process_cpu_seconds_total` | Counter | Total CPU time consumed |
| `process_resident_memory_bytes` | Gauge | Resident memory size |
| `gunicorn_workers_active` | Gauge | Active Gunicorn workers |
| `gunicorn_requests_active` | Gauge | Concurrent requests in processing |

---

### 6.5.5 Key Performance Indicators (KPIs)

#### 6.5.5.1 Service Level Objectives (SLOs)

The following SLOs define the target service quality levels, derived from Section 1.2.3 and Section 6.1.7.2:

| KPI | Target | Alert Threshold | Measurement |
|-----|--------|-----------------|-------------|
| API Availability | ≥ 99.5% | < 99% | Successful responses / total requests |
| Parse Success Rate | ≥ 99% | < 95% | Successful parses / total attempts |
| Geocoding Success Rate | ≥ 90% | < 80% | Successfully geocoded / total addresses |
| P95 Latency | < 500ms | > 1000ms | 95th percentile response time |
| Error Rate | < 1% | > 5% | Error responses / total requests |
| Error Response Clarity | 100% | N/A | Actionable error messages |
| Validation Coverage | ≥ 95% | N/A | Data quality issues detected |

#### 6.5.5.2 Performance Time Budget

Single request performance is distributed across processing stages with a 500ms total budget:

| Stage | Target Duration | Bottleneck Factor |
|-------|-----------------|-------------------|
| Request Reception | < 10ms | Network latency |
| Parsing | < 50ms | String processing |
| Validation | < 20ms | Rule evaluation |
| Normalization | < 10ms | String transformations |
| Geocoding | < 400ms | External API call |
| Response Formation | < 10ms | JSON serialization |
| **Total** | **< 500ms** | Geocoding API (primary) |

#### 6.5.5.3 Performance Time Budget Visualization

```mermaid
gantt
    title Single Address Request Time Budget (500ms Target)
    dateFormat X
    axisFormat %L ms
    
    section Request
    Reception and Validation    :a1, 0, 10
    
    section Pipeline
    Parsing                     :a2, 10, 60
    Validation                  :a3, 60, 80
    Normalization               :a4, 80, 90
    
    section External
    Geocoding API Call          :a5, 90, 490
    
    section Response
    Response Formation          :a6, 490, 500
```

#### 6.5.5.4 Batch Processing Targets

| Batch Size | Target Duration | Per-Address Budget |
|------------|-----------------|-------------------|
| 1 address | < 500ms | 500ms |
| 10 addresses | < 6s | 600ms |
| 50 addresses | < 30s | 600ms |
| 100 addresses | < 60s | 600ms |
| 1000 addresses | < 10 min | 600ms |

---

### 6.5.6 Alert Management Framework

#### 6.5.6.1 Alert Threshold Matrix

| Alert Name | Condition | Severity | Action |
|------------|-----------|----------|--------|
| High Error Rate | Error rate > 5% for 5 minutes | Critical | Page on-call |
| Elevated Latency | P95 latency > 1000ms for 5 minutes | Warning | Notify team |
| Availability Drop | Success rate < 99% for 5 minutes | Critical | Page on-call |
| Geocoding Provider Down | Provider error rate > 50% | Warning | Fallback active alert |
| Container Unhealthy | Health check failure × 3 | Critical | Auto-restart |
| High Memory Usage | Memory > 80% limit | Warning | Scale consideration |
| CPU Saturation | CPU > 70% average sustained | Warning | Scale out trigger |

#### 6.5.6.2 Alert Routing Flow

```mermaid
flowchart TB
    subgraph MetricSource["Metric Sources"]
        APP_METRICS["Application Metrics"]
        SYSTEM_METRICS["System Metrics"]
        HEALTH_CHECKS["Health Check Status"]
    end
    
    subgraph AlertEvaluation["Alert Evaluation"]
        THRESHOLDS{{"Threshold\nEvaluation"}}
    end
    
    subgraph AlertSeverity["Alert Classification"]
        CRITICAL["CRITICAL\nImmediate Action"]
        WARNING["WARNING\nInvestigate"]
        INFO["INFO\nAwareness"]
    end
    
    subgraph Routing["Alert Routing"]
        ONCALL["On-Call Engineer\n(PagerDuty/OpsGenie)"]
        TEAM_CHANNEL["Team Channel\n(Slack/Teams)"]
        DASHBOARD["Dashboard\nVisualization"]
    end
    
    APP_METRICS --> THRESHOLDS
    SYSTEM_METRICS --> THRESHOLDS
    HEALTH_CHECKS --> THRESHOLDS
    
    THRESHOLDS -->|"Error Rate > 5%"| CRITICAL
    THRESHOLDS -->|"Availability < 99%"| CRITICAL
    THRESHOLDS -->|"Health Check Failure"| CRITICAL
    
    THRESHOLDS -->|"Latency > 1000ms"| WARNING
    THRESHOLDS -->|"Provider Error > 50%"| WARNING
    THRESHOLDS -->|"Memory > 80%"| WARNING
    
    THRESHOLDS -->|"Normal Operation"| INFO
    
    CRITICAL --> ONCALL
    CRITICAL --> TEAM_CHANNEL
    
    WARNING --> TEAM_CHANNEL
    WARNING --> DASHBOARD
    
    INFO --> DASHBOARD
```

#### 6.5.6.3 Auto-Scaling Alert Integration

Per Section 6.1.4.2, the following metrics trigger automatic scaling actions:

| Metric | Scale Out Threshold | Scale In Threshold | Cooldown |
|--------|--------------------|--------------------|----------|
| CPU Utilization | > 70% average | < 30% average | 300s (out), 600s (in) |
| Request Queue Depth | > 100 pending | N/A | 120s |
| Memory Utilization | > 80% | N/A | 300s |
| Error Rate | > 5% | N/A | Alert only (no auto-scale) |

---

### 6.5.7 Incident Response Framework

#### 6.5.7.1 Recovery Strategy by Scenario

| Scenario | Detection Method | Recovery Approach | RTO Target |
|----------|------------------|-------------------|------------|
| Container failure | Health check failure | Orchestrator restarts container | < 1 minute |
| Node failure | Node health monitoring | Load balancer routes to healthy nodes | < 30 seconds |
| Provider failure | HTTP error responses | Automatic fallback to alternate provider | Immediate |
| Region failure | Cross-region monitoring | Deploy to alternate region (if configured) | < 15 minutes |
| Complete outage | External monitoring | Manual intervention, redeploy from CI/CD | < 30 minutes |

#### 6.5.7.2 Service Degradation Policies

| Condition | Degradation Level | User Impact | Recovery Action |
|-----------|-------------------|-------------|-----------------|
| All geocoding providers unavailable | Partial service | Addresses parsed but not geocoded | Return results with `geocoding_error` |
| High latency from provider | Reduced throughput | Increased response times | Automatic timeout after 10s |
| Rate limiting active | Throttled service | Some requests delayed | Exponential backoff with retry |
| Memory pressure | Restricted batch size | Larger batches rejected | Reduce max batch size temporarily |

#### 6.5.7.3 Incident Response Flow

```mermaid
flowchart TB
    subgraph Detection["Incident Detection"]
        ALERT["Alert Triggered"]
        HEALTH_FAIL["Health Check\nFailure"]
        USER_REPORT["User Report"]
    end
    
    subgraph Classification["Incident Classification"]
        CLASSIFY{{"Severity\nAssessment"}}
        SEV1["SEV1: Complete Outage"]
        SEV2["SEV2: Partial Degradation"]
        SEV3["SEV3: Minor Issue"]
    end
    
    subgraph AutoRecovery["Automatic Recovery"]
        AUTO_RESTART["Container Restart"]
        AUTO_FALLBACK["Provider Fallback"]
        AUTO_SCALE["Auto-Scale Out"]
    end
    
    subgraph ManualResponse["Manual Response"]
        ONCALL_PAGE["Page On-Call"]
        INVESTIGATE["Investigate Root Cause"]
        MITIGATE["Apply Mitigation"]
    end
    
    subgraph Resolution["Resolution"]
        VERIFY["Verify Recovery"]
        DOCUMENT["Document Incident"]
        IMPROVE["Improvement Action"]
    end
    
    ALERT --> CLASSIFY
    HEALTH_FAIL --> CLASSIFY
    USER_REPORT --> CLASSIFY
    
    CLASSIFY -->|"Service Down"| SEV1
    CLASSIFY -->|"Degraded"| SEV2
    CLASSIFY -->|"Minor"| SEV3
    
    SEV1 --> ONCALL_PAGE
    SEV1 --> AUTO_RESTART
    
    SEV2 --> AUTO_FALLBACK
    SEV2 --> AUTO_SCALE
    SEV2 --> INVESTIGATE
    
    SEV3 --> INVESTIGATE
    
    AUTO_RESTART --> VERIFY
    AUTO_FALLBACK --> VERIFY
    AUTO_SCALE --> VERIFY
    
    ONCALL_PAGE --> INVESTIGATE
    INVESTIGATE --> MITIGATE
    MITIGATE --> VERIFY
    
    VERIFY --> DOCUMENT
    DOCUMENT --> IMPROVE
```

#### 6.5.7.4 Geocoding Provider Resilience Monitoring

| Provider | Max Retries | Initial Backoff | Multiplier | Max Backoff |
|----------|-------------|-----------------|------------|-------------|
| US Census | 1 | 1 second | 2x | 5 seconds |
| Nominatim | 1 | 2 seconds | 2x | 10 seconds |
| Google Maps | 2 | 0.5 seconds | 2x | 5 seconds |
| SmartyStreets | 2 | 0.5 seconds | 2x | 5 seconds |

---

### 6.5.8 Error Classification and Monitoring

#### 6.5.8.1 Error Type Taxonomy

Per Section 4.6, errors are classified by processing stage for precise monitoring and troubleshooting:

| Error Type | Stage | Description | Alerting |
|------------|-------|-------------|----------|
| `parse_error` | Parsing | Unable to extract address components | Aggregate monitoring |
| `invalid_state` | Validation | Unrecognized state code | Aggregate monitoring |
| `invalid_zip` | Validation | Malformed ZIP code format | Aggregate monitoring |
| `missing_component` | Validation | Required field absent | Aggregate monitoring |
| `normalization_error` | Normalization | Unable to normalize value | Aggregate monitoring |
| `geocoding_error` | Geocoding | Provider API failure | Provider health alert |
| `geocoding_no_match` | Geocoding | Address not found by provider | Aggregate monitoring |

#### 6.5.8.2 HTTP Error Response Monitoring

| HTTP Status | Condition | Monitoring Action |
|-------------|-----------|-------------------|
| 200 OK | Request processed (success or domain error) | Success counter |
| 400 Bad Request | Invalid request format | Client error tracking |
| 413 Payload Too Large | Batch size exceeds limit | Limit violation tracking |
| 415 Unsupported Media Type | Invalid content type | Format error tracking |
| 500 Internal Server Error | Unexpected server failure | Critical alert trigger |

---

### 6.5.9 Dashboard Architecture

#### 6.5.9.1 Dashboard Layout Specification

While detailed dashboard implementation is deferred to Phase 2, the following dashboard structure is recommended for operational visibility:

```mermaid
flowchart TB
    subgraph MainDashboard["Operations Dashboard"]
        subgraph Overview["Service Overview Panel"]
            AVAILABILITY["Availability\n99.5% Target"]
            REQUEST_RATE["Request Rate\nrps"]
            ERROR_RATE["Error Rate\n< 1% Target"]
            LATENCY["P95 Latency\n< 500ms Target"]
        end
        
        subgraph Pipeline["Processing Pipeline Panel"]
            PARSE_SUCCESS["Parse\nSuccess Rate"]
            VALIDATE_SUCCESS["Validation\nSuccess Rate"]
            GEOCODE_SUCCESS["Geocoding\nSuccess Rate"]
        end
        
        subgraph Providers["Provider Health Panel"]
            CENSUS_STATUS["US Census\nStatus"]
            NOM_STATUS["Nominatim\nStatus"]
            GOOGLE_STATUS["Google Maps\nStatus"]
            SMARTY_STATUS["SmartyStreets\nStatus"]
        end
        
        subgraph Resources["Resource Utilization Panel"]
            CPU_USAGE["CPU\nUtilization"]
            MEMORY_USAGE["Memory\nUtilization"]
            CONTAINER_COUNT["Container\nInstances"]
        end
    end
```

#### 6.5.9.2 Dashboard Panel Definitions

| Panel | Metrics Displayed | Refresh Interval |
|-------|-------------------|------------------|
| Service Overview | Availability, Request Rate, Error Rate, P95 Latency | 30 seconds |
| Processing Pipeline | Stage success rates, processing times | 30 seconds |
| Provider Health | Provider availability, response times, fallback events | 1 minute |
| Resource Utilization | CPU, Memory, Container count | 30 seconds |
| Error Analysis | Error breakdown by type and stage | 1 minute |
| Batch Processing | Batch sizes, throughput, processing times | 1 minute |

---

### 6.5.10 Capacity Tracking and Planning

#### 6.5.10.1 Scaling Configuration

Per Section 6.1.4.2, the service implements auto-scaling based on resource utilization:

| Parameter | Minimum | Maximum | Rationale |
|-----------|---------|---------|-----------|
| Container Instances | 2 | 20 | High availability minimum; cost control maximum |
| Gunicorn Workers per Instance | 3 | 9 | Based on CPU cores (2n+1 formula) |
| Memory per Instance | 256 MB | 1 GB | Flask application footprint |

#### 6.5.10.2 Resource Allocation per Container

| Resource | Request (Minimum) | Limit (Maximum) | Rationale |
|----------|-------------------|-----------------|-----------|
| CPU | 0.25 cores | 1.0 core | Processing is I/O-bound |
| Memory | 256 MB | 512 MB | Flask + Gunicorn + buffers |
| Ephemeral Storage | 100 MB | 500 MB | Temporary CSV file storage |

#### 6.5.10.3 Capacity Monitoring Metrics

| Metric | Capacity Indicator | Scaling Trigger |
|--------|--------------------|-----------------| 
| CPU utilization trend | Processing capacity | > 70% sustained |
| Memory utilization trend | Memory pressure | > 80% sustained |
| Request queue depth | Request backlog | > 100 pending |
| Container instance count | Horizontal scale factor | Approaching max |
| Worker utilization | Per-instance capacity | All workers active |

---

### 6.5.11 CI/CD Pipeline Monitoring

#### 6.5.11.1 Pipeline Quality Gates

Per Section 4.8, the following quality gates provide deployment monitoring:

| Stage | Tool | Success Criteria | Duration Target |
|-------|------|------------------|-----------------|
| Lint Check | Black, Flake8, isort | Zero violations | < 1 minute |
| Type Check | MyPy | Zero type errors | < 2 minutes |
| Unit Tests | pytest | 100% pass, ≥90% coverage | < 5 minutes |
| Docker Build | Docker | Image builds successfully | < 3 minutes |
| Deploy Staging | Docker, AWS | Health checks pass | < 5 minutes |
| Smoke Tests | pytest (integration) | All endpoints respond | < 2 minutes |
| Deploy Production | Docker, AWS | Health checks pass | < 5 minutes |

#### 6.5.11.2 Deployment Health Verification

```mermaid
flowchart TB
    subgraph DeploymentPipeline["Deployment Health Monitoring"]
        DEPLOY["Deploy Container"]
        WAIT_INIT["Wait for\nInitialization"]
        HEALTH_CHECK["Execute\nHealth Check"]
        READY_CHECK["Execute\nReadiness Check"]
        SMOKE_TEST["Run\nSmoke Tests"]
    end
    
    subgraph Verification["Verification Gates"]
        HEALTH_OK{{"Health\nOK?"}}
        READY_OK{{"Ready\nOK?"}}
        SMOKE_OK{{"Smoke\nOK?"}}
    end
    
    subgraph Outcomes["Outcomes"]
        SUCCESS["Deployment\nSuccessful"]
        ROLLBACK["Rollback\nTriggered"]
    end
    
    DEPLOY --> WAIT_INIT
    WAIT_INIT --> HEALTH_CHECK
    HEALTH_CHECK --> HEALTH_OK
    
    HEALTH_OK -->|"Yes"| READY_CHECK
    HEALTH_OK -->|"No (3x)"| ROLLBACK
    
    READY_CHECK --> READY_OK
    READY_OK -->|"Yes"| SMOKE_TEST
    READY_OK -->|"No (3x)"| ROLLBACK
    
    SMOKE_TEST --> SMOKE_OK
    SMOKE_OK -->|"Yes"| SUCCESS
    SMOKE_OK -->|"No"| ROLLBACK
```

---

### 6.5.12 Gunicorn Server Monitoring

#### 6.5.12.1 Server Configuration for Observability

The Gunicorn WSGI server configuration includes monitoring-relevant settings, as specified in Section 3.6.3:

| Parameter | Value | Monitoring Relevance |
|-----------|-------|---------------------|
| `bind` | `0.0.0.0:8000` | Health check endpoint |
| `workers` | `2 * cpu_count() + 1` | Worker count metric |
| `worker_class` | `sync` | Worker type tracking |
| `timeout` | 30 | Request timeout monitoring |
| `keepalive` | 2 | Connection persistence |
| `errorlog` | `-` (stdout) | Error log collection |
| `accesslog` | `-` (stdout) | Access log collection |
| `loglevel` | `info` | Log verbosity level |
| `max_requests` | 1000 | Worker recycling tracking |
| `max_requests_jitter` | 50 | Staggered restart monitoring |

#### 6.5.12.2 Worker Health Monitoring

| Metric | Description | Alert Condition |
|--------|-------------|-----------------|
| Active Workers | Number of workers processing requests | < min workers |
| Worker Restarts | Worker recycle events | Excessive restarts |
| Request Timeouts | Requests exceeding 30s timeout | Increasing trend |
| Worker Memory | Per-worker memory consumption | > expected baseline |

---

### 6.5.13 Future Observability Enhancements

#### 6.5.13.1 Phase 2 Roadmap Items

The following observability capabilities are designated for future phases:

| Capability | Phase | Dependency |
|------------|-------|------------|
| OpenTelemetry distributed tracing | Phase 2 | Tracing infrastructure |
| Grafana dashboard implementation | Phase 2 | Prometheus/Grafana stack |
| Advanced alerting (PagerDuty/OpsGenie) | Phase 2 | Alert infrastructure |
| APM integration | Phase 2 | APM tool selection |
| Log analytics platform | Phase 2 | ELK/Splunk selection |
| SLO burn rate alerting | Phase 2 | SLO tracking maturity |
| Custom business metrics | Phase 2 | Business requirements |
| Synthetic monitoring | Phase 2 | External probe infrastructure |

#### 6.5.13.2 OpenTelemetry Integration Plan

| Component | Implementation | Priority |
|-----------|----------------|----------|
| Trace context propagation | Request ID to W3C Trace Context | High |
| Span instrumentation | Flask middleware integration | High |
| Exporter configuration | OTLP exporter to collector | Medium |
| Sampling strategy | Head-based sampling configuration | Medium |
| Baggage propagation | Business context forwarding | Low |

---

### 6.5.14 References

#### Technical Specification Sections Referenced

- `1.2 System Overview` — KPIs, success criteria, measurable objectives
- `2.1 Feature Catalog` — Feature F-008 Error Reporting requirements
- `3.6 Development & Deployment` — Gunicorn configuration, Docker deployment
- `4.6 ERROR HANDLING WORKFLOWS` — Error classification and recovery flow
- `4.8 CI/CD PIPELINE WORKFLOW` — Quality gates and deployment stages
- `4.9 PERFORMANCE AND TIMING CONSIDERATIONS` — Performance time budgets
- `5.4 CROSS-CUTTING CONCERNS` — Monitoring, logging, security, deployment
- `6.1 Core Services Architecture` — Health checks, KPIs, auto-scaling, resilience
- `6.3 Integration Architecture` — Health check integration, retry configuration
- `6.4 Security Architecture` — PII redaction, audit logging requirements

#### Source Files Referenced

- `app/api/routes.py` — Health check endpoint handlers, request logging
- `app/api/schemas.py` — Request validation, input sanitization
- `app/services/parser.py` — Parsing stage metrics
- `app/services/validator.py` — Validation stage metrics
- `app/services/normalizer.py` — Normalization stage metrics
- `app/services/geocoder.py` — Provider metrics, fallback logging
- `app/utils/error_handler.py` — Error classification, PII redaction
- `gunicorn.conf.py` — WSGI server monitoring configuration

## 6.6 Testing Strategy

### 6.6.1 Overview and Applicability

The Address Geocoding Service requires a comprehensive testing strategy to ensure reliability, accuracy, and performance of the address processing pipeline. As a Python 3 Flask application rewritten from Node.js, the testing approach leverages Python's mature testing ecosystem with pytest as the primary framework.

#### 6.6.1.1 Testing Strategy Classification

| Aspect | Approach | Rationale |
|--------|----------|-----------|
| **Testing Framework** | pytest with Flask extensions | Industry standard for Python web applications |
| **Coverage Target** | ≥90% line coverage | CI/CD quality gate requirement |
| **Test Architecture** | Layered by component | Matches service component boundaries |
| **External Dependencies** | Mocked providers | Deterministic, isolated test execution |
| **Test Data** | Sample CSV + fixtures | `geoaddress-50-csv.csv` provides real-world scenarios |

#### 6.6.1.2 Testing Scope Alignment

The testing strategy covers all features defined in the system requirements:

| Feature ID | Feature Name | Test Priority | Coverage Focus |
|------------|--------------|---------------|----------------|
| F-001 | CSV File Upload & Parsing | Critical | File handling, RFC-4180 parsing |
| F-002 | Single Address API | Critical | End-to-end pipeline |
| F-003 | Batch Address API | Critical | Batch processing, fault tolerance |
| F-004 | Address Parsing | Critical | Component extraction accuracy |
| F-005 | Address Validation | Critical | Rule enforcement, error generation |
| F-006 | Data Normalization | Critical | Transformation accuracy |
| F-007 | Geocoding Integration | Critical | Provider integration, fallback |
| F-008 | Error Reporting | High | Error classification, message clarity |

```mermaid
flowchart TB
    subgraph TestingLayers[Testing Pyramid]
        subgraph UnitTests[Unit Tests - 70%]
            UT_PARSER[Parser Tests]
            UT_VALIDATOR[Validator Tests]
            UT_NORMALIZER[Normalizer Tests]
            UT_GEOCODER[Geocoder Tests]
            UT_ERROR[Error Handler Tests]
        end
        
        subgraph IntegrationTests[Integration Tests - 20%]
            IT_API[API Endpoint Tests]
            IT_CSV[CSV Processing Tests]
            IT_PIPELINE[Pipeline Integration Tests]
        end
        
        subgraph E2ETests[E2E Tests - 10%]
            E2E_SINGLE[Single Address Flow]
            E2E_BATCH[Batch Processing Flow]
            E2E_UPLOAD[CSV Upload Flow]
        end
    end
    
    E2ETests --> IntegrationTests
    IntegrationTests --> UnitTests
```

---

### 6.6.2 Unit Testing

#### 6.6.2.1 Testing Framework and Tools

The unit testing framework leverages pytest with Flask-specific extensions for comprehensive test coverage.

| Tool | Version | Purpose | Configuration |
|------|---------|---------|---------------|
| pytest | ≥8.0.0 | Test framework | `pytest.ini` or `pyproject.toml` |
| pytest-flask | ≥1.3.0 | Flask test utilities | Application factory support |
| pytest-cov | ≥4.1.0 | Coverage reporting | ≥90% threshold |

#### Supporting Development Tools

| Tool | Version | Purpose | Enforcement |
|------|---------|---------|-------------|
| Black | ≥24.0.0 | Code formatting | CI/CD lint stage |
| Flake8 | ≥7.0.0 | Style linting | CI/CD lint stage |
| MyPy | ≥1.8.0 | Static type checking | CI/CD type stage |
| isort | ≥5.13.0 | Import sorting | CI/CD lint stage |

#### 6.6.2.2 Test Organization Structure

The test directory structure mirrors the application architecture for maintainability:

```
tests/
├── __init__.py
├── conftest.py                    # Shared fixtures, Flask app factory
├── test_api/
│   ├── __init__.py
│   ├── test_routes.py             # API endpoint tests
│   └── test_schemas.py            # Schema validation tests
├── test_services/
│   ├── __init__.py
│   ├── test_parser.py             # Address parsing tests (F-004)
│   ├── test_validator.py          # Validation tests (F-005)
│   ├── test_normalizer.py         # Normalization tests (F-006)
│   └── test_geocoder.py           # Geocoding tests (F-007)
├── test_utils/
│   ├── __init__.py
│   ├── test_csv_handler.py        # CSV processing tests (F-001)
│   └── test_error_handler.py      # Error reporting tests (F-008)
├── fixtures/
│   ├── valid_addresses.json       # Valid address fixtures
│   ├── invalid_addresses.json     # Invalid address fixtures
│   └── provider_responses.json    # Mocked provider responses
└── data/
    └── geoaddress-50-csv.csv      # Sample test data (50 Ohio addresses)
```

#### 6.6.2.3 Test Naming Conventions

| Convention | Pattern | Example |
|------------|---------|---------|
| Test file | `test_<module>.py` | `test_parser.py` |
| Test class | `Test<Component>` | `TestAddressParser` |
| Test method | `test_<scenario>_<expected_outcome>` | `test_parse_valid_address_returns_components` |
| Fixture | `<resource>_fixture` | `valid_address_fixture` |

#### 6.6.2.4 Mocking Strategy

External dependencies require mocking for deterministic test execution:

```mermaid
flowchart LR
    subgraph TestEnvironment[Test Environment]
        TEST[Test Case]
        MOCK_GEO[Mock Geocoder]
        MOCK_HTTP[Mock HTTP Client]
    end
    
    subgraph Mocked[Mocked Components]
        CENSUS_MOCK[US Census Mock]
        NOM_MOCK[Nominatim Mock]
        GOOGLE_MOCK[Google Maps Mock]
        SMARTY_MOCK[SmartyStreets Mock]
    end
    
    TEST --> MOCK_GEO
    MOCK_GEO --> CENSUS_MOCK
    MOCK_GEO --> NOM_MOCK
    MOCK_GEO --> GOOGLE_MOCK
    MOCK_GEO --> SMARTY_MOCK
    
    TEST --> MOCK_HTTP
```

#### Provider Mocking Requirements

| Provider | Mock Scenarios | Authentication Mock |
|----------|----------------|---------------------|
| US Census | Success, timeout, no-match | None required |
| Nominatim | Success, rate-limit, timeout | User-Agent header |
| Google Maps | Success, auth-error, quota-exceeded | API key validation |
| SmartyStreets | Success, auth-error, timeout | Auth ID + Token |

#### 6.6.2.5 Flask Test Client Configuration

The pytest-flask extension provides a test client fixture for HTTP request simulation:

```python
# tests/conftest.py

import pytest
from app import create_app

@pytest.fixture
def app():
    """Create Flask application configured for testing."""
    app = create_app({
        'TESTING': True,
        'GEOCODING_PROVIDER': 'mock'
    })
    yield app

@pytest.fixture
def client(app):
    """Create test client for HTTP request simulation."""
    return app.test_client()

@pytest.fixture
def runner(app):
    """Create CLI runner for command testing."""
    return app.test_cli_runner()
```

#### 6.6.2.6 Code Coverage Requirements

| Metric | Target | Enforcement | Action on Failure |
|--------|--------|-------------|-------------------|
| Line Coverage | ≥90% | CI/CD quality gate | Block deployment |
| Branch Coverage | ≥85% | Advisory | Warning in report |
| Function Coverage | 100% | CI/CD quality gate | Block deployment |

---

### 6.6.3 Unit Test Specifications by Component

#### 6.6.3.1 Address Parser Tests (F-004)

| Test Case | Input | Expected Output | Requirement |
|-----------|-------|-----------------|-------------|
| Parse standard address | `"3505 Wittmer Rd, Mansfield, OH, 44903"` | Components extracted | F-004-RQ-001 |
| Parse with abbreviations | `"123 Main St, Columbus, OH, 43215"` | Handle `St` abbreviation | F-004-RQ-005 |
| Parse state route | `"2607 State Route 603, Shiloh, OH, 44878"` | Handle route designation | F-004-RQ-006 |
| Parse ZIP+4 | `"100 Oak Ave, Mansfield, OH, 44903-9722"` | Full ZIP preserved | F-004-RQ-004 |
| Parse embedded comma | `"1000 N Trimble Rd, Mansfield, OH, 44906"` | Handle quoted CSV | F-001-RQ-003 |

#### 6.6.3.2 Validator Tests (F-005)

Tests must cover all validation rules (VR-001 through VR-006):

| Rule ID | Test Case | Input | Expected Error |
|---------|-----------|-------|----------------|
| VR-001 | Missing street | `street: ""` | `missing_component` |
| VR-002 | Missing city | `city: ""` | `missing_component` |
| VR-003 | Missing state | `state: ""` | `missing_component` |
| VR-004 | Invalid state code | `state: "XX"` | `invalid_state` |
| VR-004 | Valid state code | `state: "OH"` | No error |
| VR-005 | Missing ZIP | `zip: ""` | `missing_component` |
| VR-006 | Invalid ZIP format | `zip: "1234"` | `invalid_zip` |
| VR-006 | Valid 5-digit ZIP | `zip: "44903"` | No error |
| VR-006 | Valid ZIP+4 | `zip: "44903-9722"` | No error |

#### 6.6.3.3 Normalizer Tests (F-006)

| Operation | Input | Expected Output | Requirement |
|-----------|-------|-----------------|-------------|
| City case normalization | `"MANSFIELD"` | `"Mansfield"` | F-006-RQ-001 |
| State uppercase | `" oh "` | `"OH"` | F-006-RQ-002 |
| Whitespace trim | `"  3505 WITTMER  RD  "` | `"3505 Wittmer Rd"` | F-006-RQ-003 |
| ZIP split (ZIP+4) | `"44903-9722"` | `zip5: "44903", zip4: "9722"` | F-006-RQ-004 |
| ZIP pass-through | `"44903"` | `zip5: "44903", zip4: null` | F-006-RQ-004 |
| Collapse internal spaces | `"123   Main   St"` | `"123 Main St"` | F-006-RQ-005 |

#### 6.6.3.4 Geocoder Tests (F-007)

| Test Case | Mock Response | Expected Result | Requirement |
|-----------|---------------|-----------------|-------------|
| Successful geocoding | `{lat: 40.76, lng: -82.52}` | Coordinates returned | F-007-RQ-002 |
| Provider timeout | Connection timeout | Retry triggered | F-007-RQ-004 |
| No match found | Empty result | `geocoding_no_match` | F-007-RQ-004 |
| Fallback triggered | Primary fails | Next provider called | F-007-RQ-005 |
| All providers fail | All fail | `geocoding_error` | F-007-RQ-004 |
| Confidence score | `{confidence: 0.95}` | Score normalized | F-007-RQ-003 |

#### 6.6.3.5 Error Handler Tests (F-008)

| Error Type | Stage | Test Validation | Requirement |
|------------|-------|-----------------|-------------|
| `parse_error` | Parsing | Error structure, message | F-008-RQ-001 |
| `invalid_state` | Validation | Error type, raw value | F-008-RQ-002 |
| `invalid_zip` | Validation | Error type, raw value | F-008-RQ-002 |
| `missing_component` | Validation | Field identification | F-008-RQ-002 |
| `geocoding_error` | Geocoding | Provider info, retry count | F-008-RQ-003 |
| `geocoding_no_match` | Geocoding | Address included | F-008-RQ-004 |
| Actionable message | All | Human-readable guidance | F-008-RQ-005 |

---

### 6.6.4 Integration Testing

#### 6.6.4.1 Service Integration Test Approach

Integration tests verify component interactions within the Flask application boundary:

```mermaid
flowchart TB
    subgraph IntegrationScope[Integration Test Scope]
        subgraph APILayer[API Layer]
            ROUTES[Flask Routes]
            SCHEMAS[Schema Validation]
        end
        
        subgraph ProcessingLayer[Processing Layer]
            PARSER[Parser Service]
            VALIDATOR[Validator Service]
            NORMALIZER[Normalizer Service]
            GEOCODER[Geocoder Service]
        end
        
        subgraph UtilityLayer[Utility Layer]
            CSV[CSV Handler]
            ERROR[Error Handler]
        end
    end
    
    subgraph Mocked[Mocked External]
        PROVIDERS[Geocoding Providers]
    end
    
    ROUTES --> SCHEMAS
    SCHEMAS --> PARSER
    PARSER --> VALIDATOR
    VALIDATOR --> NORMALIZER
    NORMALIZER --> GEOCODER
    GEOCODER -.->|Mocked| PROVIDERS
    
    PARSER -.-> ERROR
    VALIDATOR -.-> ERROR
    GEOCODER -.-> ERROR
```

#### 6.6.4.2 API Testing Strategy

#### Endpoint Test Matrix

| Endpoint | Method | Test Scenarios | Content-Type |
|----------|--------|----------------|--------------|
| `/api/address` | POST | Valid address, invalid format, empty body | `application/json` |
| `/api/addresses` | POST | Valid batch, oversized batch, mixed results | `application/json` |
| `/api/upload` | POST | Valid CSV, invalid file type, oversized file | `multipart/form-data` |
| `/health` | GET | Service running | N/A |
| `/ready` | GET | Dependencies available | N/A |

#### HTTP Response Code Testing

| HTTP Status | Condition | Test Validation |
|-------------|-----------|-----------------|
| 200 OK | Successful processing | Response body structure |
| 400 Bad Request | Invalid request format | Error message content |
| 413 Payload Too Large | Batch > 1000 addresses | Size limit enforcement |
| 415 Unsupported Media Type | Wrong content type | Content-Type validation |
| 500 Internal Server Error | Unexpected failure | Error logging |

#### 6.6.4.3 Database Integration Testing

**Note:** Per constraint C-002, no database or caching layer is implemented. Database integration testing is **not applicable** for this stateless service architecture.

#### 6.6.4.4 External Service Mocking

Geocoding provider mocks simulate all response scenarios:

| Provider | Mock Configuration | Test Scenarios |
|----------|-------------------|----------------|
| US Census | No auth required | Success, timeout (10s), no-match |
| Nominatim | User-Agent header | Success, rate-limit (429), timeout |
| Google Maps | API key in env var | Success, auth-error (403), quota-exceeded |
| SmartyStreets | Auth ID + Token | Success, auth-error, timeout |

#### Retry Configuration Testing

| Provider | Max Retries | Initial Backoff | Max Backoff | Test Validation |
|----------|-------------|-----------------|-------------|-----------------|
| US Census | 1 | 1s | 5s | Retry count, timing |
| Nominatim | 1 | 2s | 10s | Retry count, timing |
| Google Maps | 2 | 0.5s | 5s | Retry count, timing |
| SmartyStreets | 2 | 0.5s | 5s | Retry count, timing |

#### 6.6.4.5 Test Environment Management

| Environment | Purpose | Configuration |
|-------------|---------|---------------|
| Local Development | Developer testing | `pytest.ini` with `TESTING=True` |
| CI/CD Pipeline | Automated testing | GitHub Actions workflow |
| Staging | Pre-production validation | Docker container with smoke tests |

---

### 6.6.5 End-to-End Testing

#### 6.6.5.1 E2E Test Scenarios

End-to-end tests validate complete user journeys through the system:

```mermaid
flowchart LR
    subgraph E2ETests[E2E Test Scenarios]
        subgraph SingleAddress[Single Address Journey]
            SA_INPUT[JSON Request] --> SA_PARSE[Parse]
            SA_PARSE --> SA_VALIDATE[Validate]
            SA_VALIDATE --> SA_NORMALIZE[Normalize]
            SA_NORMALIZE --> SA_GEOCODE[Geocode]
            SA_GEOCODE --> SA_RESPONSE[JSON Response]
        end
        
        subgraph BatchAddress[Batch Address Journey]
            BA_INPUT[JSON Array] --> BA_ITERATE[Iterate]
            BA_ITERATE --> BA_PROCESS[Process Each]
            BA_PROCESS --> BA_AGGREGATE[Aggregate]
            BA_AGGREGATE --> BA_RESPONSE[JSON Response]
        end
        
        subgraph CSVUpload[CSV Upload Journey]
            CSV_UPLOAD[File Upload] --> CSV_PARSE[Parse CSV]
            CSV_PARSE --> CSV_EXTRACT[Extract Addresses]
            CSV_EXTRACT --> CSV_PROCESS[Process Batch]
            CSV_PROCESS --> CSV_RESPONSE[JSON Response]
        end
    end
```

#### Single Address E2E Test Cases

| Test Case | Input | Expected Output | Performance |
|-----------|-------|-----------------|-------------|
| Complete success flow | Valid Ohio address | Geocoded result | < 500ms |
| Validation failure | Invalid state code | Error with guidance | < 100ms |
| Geocoding no-match | Non-existent address | `geocoding_no_match` | < 500ms |

#### Batch Processing E2E Test Cases

| Test Case | Batch Size | Expected Behavior | Performance Target |
|-----------|------------|-------------------|-------------------|
| All valid addresses | 50 | All geocoded | < 30s |
| Mixed valid/invalid | 50 | Partial success | < 30s |
| Maximum batch | 1000 | All processed | < 10 min |
| Oversized batch | 1001 | 413 rejection | Immediate |

#### 6.6.5.2 Test Data Setup and Teardown

#### Sample Test Data

The `geoaddress-50-csv.csv` file provides production-representative test data:

| Characteristic | Details |
|----------------|---------|
| Total Records | 50 Ohio addresses |
| Format | Single-column CSV with embedded commas |
| Cities | 7 distinct (Mansfield, Butler, Lexington, Bellville, Ashland, Perrysville, Shiloh) |
| ZIP Formats | Mix of 5-digit and ZIP+4 |
| Casing | Inconsistent (e.g., "MANSFIELD" vs "Mansfield") |
| Abbreviations | Rd, St, Ave, Dr, Trl, State Route |

#### Test Data Management

| Phase | Action | Mechanism |
|-------|--------|-----------|
| Setup | Load fixtures, initialize mocks | pytest fixtures in `conftest.py` |
| Execution | Process test data | Test client requests |
| Teardown | Clear state, reset mocks | Automatic fixture cleanup |

#### 6.6.5.3 Performance Testing Requirements

#### Single Request Performance Validation

| Stage | Target Duration | Test Validation |
|-------|-----------------|-----------------|
| Request Reception | < 10ms | Timing measurement |
| Parsing | < 50ms | Stage profiling |
| Validation | < 20ms | Stage profiling |
| Normalization | < 10ms | Stage profiling |
| Geocoding | < 400ms | Mock with latency |
| Response Formation | < 10ms | Timing measurement |
| **Total** | **< 500ms** | End-to-end timing |

#### Batch Processing Performance Validation

| Batch Size | Target Duration | Test Validation |
|------------|-----------------|-----------------|
| 1 address | < 500ms | Timing assertion |
| 10 addresses | < 6s | Timing assertion |
| 50 addresses | < 30s | Sample data test |
| 100 addresses | < 60s | Generated data test |
| 1000 addresses | < 10 min | Stress test |

#### 6.6.5.4 UI Automation Approach

**Note:** The Address Geocoding Service is a headless REST API with no user interface. UI automation testing is **not applicable** for this service architecture. API contract testing via pytest-flask serves as the equivalent validation mechanism.

#### 6.6.5.5 Cross-Browser Testing Strategy

**Note:** As a backend REST API service with no web frontend, cross-browser testing is **not applicable**. API compatibility is ensured through consistent JSON response formatting per constraint C-003.

---

### 6.6.6 Security Testing

#### 6.6.6.1 Security Test Requirements

Security testing validates all checkpoints defined in the security architecture:

```mermaid
flowchart TB
    subgraph SecurityTests[Security Test Coverage]
        subgraph InputValidation[Input Validation Tests]
            IV_CONTENT[Content-Type Validation]
            IV_SIZE[Payload Size Limits]
            IV_SANITIZE[Input Sanitization]
            IV_FILE[File Type Validation]
        end
        
        subgraph InjectionPrevention[Injection Prevention Tests]
            INJ_SQL[SQL Injection Attempts]
            INJ_SCRIPT[Script Injection Attempts]
            INJ_CMD[Command Injection Attempts]
        end
        
        subgraph ErrorHandling[Secure Error Handling Tests]
            ERR_LEAK[Information Leakage]
            ERR_STACK[Stack Trace Exposure]
            ERR_PII[PII Redaction]
        end
    end
```

#### 6.6.6.2 Security Checkpoint Test Matrix

| Checkpoint | Location | Test Input | Expected Response |
|------------|----------|------------|-------------------|
| Content-Type validation | `routes.py` | Invalid header | 415 Unsupported Media Type |
| Payload size limit | `routes.py` | Oversized payload | 413 Payload Too Large |
| Input sanitization | `schemas.py` | SQL injection string | 400 Bad Request |
| File type validation | `csv_handler.py` | Non-CSV file | 415 Unsupported Media Type |
| Script injection | `schemas.py` | `<script>` tags | 400 Bad Request |

#### 6.6.6.3 PII Protection Testing

| Test Case | Validation | Expected Behavior |
|-----------|------------|-------------------|
| Error response content | No raw addresses in response | Sanitized error messages |
| Log output validation | No PII in logs | Redacted address data |
| Request ID correlation | Tracing without PII | UUID-based correlation |

---

### 6.6.7 Test Automation

#### 6.6.7.1 CI/CD Integration

Test automation integrates with the GitHub Actions CI/CD pipeline:

```mermaid
flowchart TB
    subgraph Trigger[Pipeline Triggers]
        PUSH[Push to any branch]
        PR[Pull Request to main]
    end
    
    subgraph QualityGates[Quality Gates]
        LINT[Lint Check<br/>Black, Flake8, isort]
        TYPE[Type Check<br/>MyPy]
        TEST[Unit Tests<br/>pytest ≥90% coverage]
    end
    
    subgraph BuildStage[Build Stage]
        DOCKER_BUILD[Docker Build]
        DOCKER_TAG[Tag Image]
    end
    
    subgraph DeployStage[Deploy Stage]
        STAGING[Deploy Staging]
        SMOKE[Smoke Tests]
        PROD[Deploy Production]
    end
    
    PUSH --> LINT
    PR --> LINT
    
    LINT -->|Pass| TYPE
    LINT -->|Fail| BLOCK1[Block Pipeline]
    
    TYPE -->|Pass| TEST
    TYPE -->|Fail| BLOCK2[Block Pipeline]
    
    TEST -->|Pass + ≥90%| DOCKER_BUILD
    TEST -->|Fail or <90%| BLOCK3[Block Pipeline]
    
    DOCKER_BUILD --> DOCKER_TAG
    DOCKER_TAG --> STAGING
    STAGING --> SMOKE
    SMOKE -->|Pass| PROD
    SMOKE -->|Fail| ROLLBACK[Rollback]
```

#### 6.6.7.2 CI/CD Stage Configuration

| Stage | Tool | Success Criteria | Duration Target |
|-------|------|------------------|-----------------|
| Lint Check | Black, Flake8, isort | Zero violations | < 1 min |
| Type Check | MyPy | Zero type errors | < 2 min |
| Unit Tests | pytest | 100% pass, ≥90% coverage | < 5 min |
| Docker Build | Docker | Image builds successfully | < 3 min |
| Deploy Staging | Docker, AWS | Health checks pass | < 5 min |
| Smoke Tests | pytest (integration) | All endpoints respond | < 2 min |
| Deploy Production | Docker, AWS | Manual approval + health OK | < 5 min |

#### 6.6.7.3 Automated Test Triggers

| Event | Test Suite Executed | Coverage Requirement |
|-------|---------------------|---------------------|
| Push to any branch | Unit tests, lint, type check | ≥90% |
| Pull request to main | Full test suite | ≥90% |
| Merge to main | Full suite + smoke tests | ≥90% |
| Scheduled (nightly) | Full suite + performance | ≥90% |

#### 6.6.7.4 Parallel Test Execution

| Configuration | Approach | Benefit |
|---------------|----------|---------|
| pytest-xdist | Parallel test workers | Reduced execution time |
| Test isolation | Independent test cases | No cross-test interference |
| Fixture scoping | Session/module fixtures | Resource efficiency |

#### 6.6.7.5 Test Reporting Requirements

| Report Type | Format | Destination |
|-------------|--------|-------------|
| Coverage report | HTML, XML | CI/CD artifacts |
| JUnit XML | XML | CI/CD test results |
| Failed test log | Plain text | Pipeline console |
| Performance metrics | JSON | Monitoring system |

#### 6.6.7.6 Failed Test Handling

| Failure Type | Action | Notification |
|--------------|--------|--------------|
| Unit test failure | Block deployment | Pipeline notification |
| Coverage below 90% | Block deployment | Pipeline notification |
| Smoke test failure | Rollback staging | Team channel alert |
| Performance regression | Warning only | Dashboard update |

#### 6.6.7.7 Flaky Test Management

| Strategy | Implementation | Enforcement |
|----------|----------------|-------------|
| Retry mechanism | `pytest-rerunfailures` with max 2 retries | Configured in `pytest.ini` |
| Flaky test tagging | `@pytest.mark.flaky` decorator | Manual review required |
| Timeout enforcement | Per-test timeout limits | Prevent hanging tests |
| Isolation verification | Random test order (`pytest-randomly`) | Ensure independence |

---

### 6.6.8 Quality Metrics

#### 6.6.8.1 Code Coverage Targets

| Metric | Target | Enforcement | Rationale |
|--------|--------|-------------|-----------|
| Line Coverage | ≥90% | CI/CD quality gate | Industry standard for critical services |
| Branch Coverage | ≥85% | Advisory warning | Complex logic verification |
| Function Coverage | 100% | CI/CD quality gate | All functions tested |
| Module Coverage | 100% | CI/CD quality gate | No untested modules |

#### 6.6.8.2 Test Success Rate Requirements

| Test Type | Pass Rate | Failure Action |
|-----------|-----------|----------------|
| Unit Tests | 100% | Block deployment |
| Integration Tests | 100% | Block deployment |
| Smoke Tests | 100% | Rollback deployment |
| Performance Tests | 95% | Warning and investigation |

#### 6.6.8.3 Performance Test Thresholds

| KPI | Target | Alert Threshold | Test Validation |
|-----|--------|-----------------|-----------------|
| API Availability | ≥99.5% | <99% | Health check response rate |
| Parse Success Rate | ≥99% | <95% | Sample data processing |
| Geocoding Success Rate | ≥90% | <80% | Mock provider responses |
| P95 Latency | <500ms | >1000ms | Timing measurements |
| Error Rate | <1% | >5% | Error response counting |
| Error Response Clarity | 100% | N/A | Message content validation |

#### 6.6.8.4 Quality Gates

```mermaid
flowchart LR
    subgraph QualityGates[Quality Gate Progression]
        GATE1[Gate 1:<br/>Lint Check]
        GATE2[Gate 2:<br/>Type Check]
        GATE3[Gate 3:<br/>Unit Tests<br/>≥90% Coverage]
        GATE4[Gate 4:<br/>Docker Build]
        GATE5[Gate 5:<br/>Smoke Tests]
    end
    
    GATE1 -->|Pass| GATE2
    GATE2 -->|Pass| GATE3
    GATE3 -->|Pass| GATE4
    GATE4 -->|Pass| GATE5
    GATE5 -->|Pass| DEPLOY[Production Deploy]
    
    GATE1 -->|Fail| BLOCK[Deployment Blocked]
    GATE2 -->|Fail| BLOCK
    GATE3 -->|Fail| BLOCK
    GATE4 -->|Fail| BLOCK
    GATE5 -->|Fail| ROLLBACK[Rollback to Previous]
```

#### 6.6.8.5 Documentation Requirements

| Artifact | Requirement | Update Trigger |
|----------|-------------|----------------|
| Test plan | Feature coverage matrix | New feature addition |
| Test case documentation | Acceptance criteria alignment | Requirement change |
| Coverage report | Available in CI/CD artifacts | Every pipeline run |
| Performance baseline | Documented thresholds | Performance change |

---

### 6.6.9 Test Environment Architecture

#### 6.6.9.1 Environment Configuration

```mermaid
flowchart TB
    subgraph TestEnvArchitecture[Test Environment Architecture]
        subgraph LocalDev[Local Development]
            DEV_FLASK[Flask Dev Server]
            DEV_PYTEST[pytest Runner]
            DEV_MOCK[Local Mocks]
        end
        
        subgraph CICD[CI/CD Environment]
            CI_RUNNER[GitHub Actions Runner]
            CI_DOCKER[Docker Build]
            CI_PYTEST[pytest Container]
        end
        
        subgraph Staging[Staging Environment]
            STG_NGINX[Nginx Proxy]
            STG_GUNICORN[Gunicorn + Flask]
            STG_MOCK[Mock Providers]
        end
    end
    
    LocalDev -->|Push| CICD
    CICD -->|Deploy| Staging
```

#### 6.6.9.2 Test Data Flow

```mermaid
flowchart LR
    subgraph TestDataFlow[Test Data Flow]
        subgraph Sources[Data Sources]
            CSV[geoaddress-50-csv.csv<br/>50 Ohio addresses]
            FIXTURES[JSON Fixtures<br/>Edge cases]
            GENERATED[Generated Data<br/>Stress tests]
        end
        
        subgraph Processing[Test Processing]
            PARSE_DATA[Parse Input]
            VALIDATE_DATA[Apply Validation]
            NORMALIZE_DATA[Normalize Values]
            GEOCODE_DATA[Mock Geocoding]
        end
        
        subgraph Validation[Result Validation]
            ASSERT_STRUCT[Structure Assertions]
            ASSERT_VALUES[Value Assertions]
            ASSERT_PERF[Performance Assertions]
        end
    end
    
    CSV --> PARSE_DATA
    FIXTURES --> PARSE_DATA
    GENERATED --> PARSE_DATA
    
    PARSE_DATA --> VALIDATE_DATA
    VALIDATE_DATA --> NORMALIZE_DATA
    NORMALIZE_DATA --> GEOCODE_DATA
    
    GEOCODE_DATA --> ASSERT_STRUCT
    GEOCODE_DATA --> ASSERT_VALUES
    GEOCODE_DATA --> ASSERT_PERF
```

#### 6.6.9.3 Resource Requirements for Test Execution

| Environment | CPU | Memory | Storage | Duration |
|-------------|-----|--------|---------|----------|
| Local pytest | 1 core | 512 MB | 100 MB | ~2 min |
| CI/CD pytest | 2 cores | 1 GB | 500 MB | ~5 min |
| Docker build | 2 cores | 2 GB | 1 GB | ~3 min |
| Staging smoke | 1 core | 512 MB | 100 MB | ~2 min |

---

### 6.6.10 Test Traceability Matrix

#### 6.6.10.1 Requirements to Test Mapping

| Requirement ID | Requirement Description | Test Type | Test Location |
|----------------|-------------------------|-----------|---------------|
| F-001-RQ-001 | Accept CSV file upload | Integration | `test_api/test_routes.py` |
| F-001-RQ-002 | Parse RFC-4180 CSV | Unit | `test_utils/test_csv_handler.py` |
| F-001-RQ-003 | Handle embedded delimiters | Unit | `test_utils/test_csv_handler.py` |
| F-002-RQ-003 | Process through full pipeline | E2E | `test_api/test_routes.py` |
| F-002-RQ-005 | Response time SLA (<500ms) | Performance | `test_api/test_routes.py` |
| F-003-RQ-002 | Batch capacity (50+ addresses) | E2E | `test_api/test_routes.py` |
| F-003-RQ-005 | Continue on individual failures | Unit | `test_api/test_routes.py` |
| F-004-RQ-005 | Handle street abbreviations | Unit | `test_services/test_parser.py` |
| F-004-RQ-006 | Handle state route designations | Unit | `test_services/test_parser.py` |
| F-005-RQ-001 | Validate state code format | Unit | `test_services/test_validator.py` |
| F-005-RQ-002 | Validate ZIP code format | Unit | `test_services/test_validator.py` |
| F-006-RQ-001 | Normalize city name casing | Unit | `test_services/test_normalizer.py` |
| F-006-RQ-004 | Split ZIP into 5-digit and extension | Unit | `test_services/test_normalizer.py` |
| F-007-RQ-001 | Call external geocoding API | Integration | `test_services/test_geocoder.py` |
| F-007-RQ-004 | Handle geocoding failures | Unit | `test_services/test_geocoder.py` |
| F-008-RQ-005 | Provide actionable error messages | Unit | `test_utils/test_error_handler.py` |

#### 6.6.10.2 KPI to Test Mapping

| KPI | Target | Test Validation | Test Frequency |
|-----|--------|-----------------|----------------|
| Parse Success Rate | ≥99% | Sample data processing | Every CI run |
| Geocoding Accuracy | ≥90% | Mock provider responses | Every CI run |
| API Response Time | <500ms | Timing assertions | Every CI run |
| Error Response Clarity | 100% | Message content validation | Every CI run |
| Validation Coverage | ≥95% | Rule coverage verification | Every CI run |
| Code Coverage | ≥90% | pytest-cov reporting | Every CI run |

---

### 6.6.11 References

#### Technical Specification Sections Referenced

- `2.1 Feature Catalog` — Feature definitions F-001 through F-008, test priority basis
- `2.2 Functional Requirements Tables` — Detailed requirements with acceptance criteria
- `2.6 Assumptions and Constraints` — System constraints C-001 through C-005
- `3.3 Open Source Dependencies` — Testing dependencies (pytest, pytest-flask, pytest-cov)
- `3.6 Development & Deployment` — Project structure, test directory layout
- `3.7 Technology Stack Summary` — Testing tools and version requirements
- `4.5 VALIDATION AND BUSINESS RULES WORKFLOW` — Validation rules VR-001 through VR-006
- `4.6 ERROR HANDLING WORKFLOWS` — Error types and recovery strategies
- `4.8 CI/CD PIPELINE WORKFLOW` — Quality gates, test stage requirements
- `4.10 SECURITY AND AUTHORIZATION CHECKPOINTS` — Security test requirements
- `5.4 CROSS-CUTTING CONCERNS` — Performance requirements, monitoring, error handling
- `6.1 Core Services Architecture` — Component responsibilities, health checks
- `6.3 Integration Architecture` — API design, provider integration, retry configuration
- `6.5 Monitoring and Observability` — KPIs, SLOs, metrics requirements

#### Source Files Referenced

- `app/__init__.py` — Flask application factory for test configuration
- `app/api/routes.py` — API endpoint handlers for integration testing
- `app/api/schemas.py` — Schema validation for security testing
- `app/services/parser.py` — Address parsing logic (F-004) unit tests
- `app/services/validator.py` — Validation rules (F-005) unit tests
- `app/services/normalizer.py` — Normalization (F-006) unit tests
- `app/services/geocoder.py` — Geocoding interface (F-007) integration tests
- `app/utils/csv_handler.py` — CSV processing (F-001) unit tests
- `app/utils/error_handler.py` — Error reporting (F-008) unit tests
- `tests/conftest.py` — pytest fixtures and Flask test client configuration
- `geoaddress-50-csv.csv` — Sample test data with 50 Ohio addresses

# 7. User Interface Design

## 7.1 OVERVIEW AND APPLICABILITY

### 7.1.1 User Interface Assessment

**No user interface required.**

The Address Geocoding Service is designed as a **pure backend REST API microservice** that provides programmatic access for address parsing, validation, normalization, and geocoding operations. Based on comprehensive analysis of the repository contents and technical specifications, no graphical user interface is implemented or required for this system.

### 7.1.2 Architecture Classification

| Aspect | Classification | Evidence |
|--------|----------------|----------|
| **System Type** | Backend API Microservice | Stateless REST architecture documented in Section 1.2 |
| **Interaction Model** | Programmatic API Calls | All endpoints return JSON, no HTML responses |
| **Client Applications** | External Consumers | Web/mobile apps interact via HTTP client libraries |
| **User Interface** | Not Applicable | No frontend assets in repository |

### 7.1.3 Repository Evidence

The source repository contains no user interface components:

| Asset Category | Status | Repository Contents |
|----------------|--------|---------------------|
| HTML Templates | ❌ Not Present | No `.html` files |
| CSS Stylesheets | ❌ Not Present | No `.css` files |
| JavaScript/TypeScript | ❌ Not Present | No `.js` or `.ts` files |
| Frontend Frameworks | ❌ Not Present | No React, Vue, Angular, or similar |
| Static Assets | ❌ Not Present | No `static/` or `public/` directories |
| View Templates | ❌ Not Present | No Jinja2 templates or view files |
| Sample Data | ✅ Present | `geoaddress-50-csv.csv` (50 Ohio address records) |

---

## 7.2 PROGRAMMATIC INTERFACE SPECIFICATION

While no graphical UI exists, the system exposes a well-defined **programmatic interface** through REST API endpoints that serve as the primary interaction boundary for all client applications.

### 7.2.1 API Interface Overview

```mermaid
flowchart TB
    subgraph ExternalClients["External Client Applications"]
        WEB["Web Applications<br/>(React, Angular, Vue)"]
        MOB["Mobile Applications<br/>(iOS, Android)"]
        INT["Internal Systems<br/>(ETL, Batch Jobs)"]
        CLI["Command Line Tools<br/>(curl, httpie)"]
    end
    
    subgraph APIBoundary["Address Geocoding Service API Boundary"]
        subgraph Endpoints["REST API Endpoints"]
            SINGLE["/api/address<br/>POST • JSON"]
            BATCH["/api/addresses<br/>POST • JSON"]
            UPLOAD["/api/upload<br/>POST • multipart/form-data"]
            HEALTH["/health<br/>GET"]
            READY["/ready<br/>GET"]
        end
    end
    
    subgraph Backend["Backend Processing (No UI)"]
        PIPELINE["Address Processing Pipeline<br/>Parse → Validate → Normalize → Geocode"]
    end
    
    WEB --> SINGLE
    WEB --> BATCH
    MOB --> SINGLE
    INT --> UPLOAD
    INT --> BATCH
    CLI --> SINGLE
    
    SINGLE --> PIPELINE
    BATCH --> PIPELINE
    UPLOAD --> PIPELINE
```

### 7.2.2 API Endpoint Specifications

| Endpoint | Method | Content-Type | Purpose | Response Format |
|----------|--------|--------------|---------|-----------------|
| `/api/address` | POST | `application/json` | Single address processing | JSON |
| `/api/addresses` | POST | `application/json` | Batch processing (≤1000 addresses) | JSON |
| `/api/upload` | POST | `multipart/form-data` | CSV file upload processing | JSON |
| `/health` | GET | N/A | Container liveness probe | JSON |
| `/ready` | GET | N/A | Container readiness probe | JSON |

### 7.2.3 Client Integration Pattern

External applications integrate with the Address Geocoding Service using standard HTTP client libraries:

```mermaid
sequenceDiagram
    participant ClientApp as Client Application
    participant HTTPClient as HTTP Client Library
    participant API as Address Geocoding API
    participant Pipeline as Processing Pipeline
    
    ClientApp->>HTTPClient: Build JSON request payload
    HTTPClient->>API: POST /api/address<br/>Content-Type: application/json
    API->>Pipeline: Process address
    Pipeline-->>API: Processing result
    API-->>HTTPClient: HTTP 200<br/>JSON response
    HTTPClient-->>ClientApp: Parse JSON response
    
    Note over ClientApp,API: All interaction is programmatic<br/>No graphical interface involved
```

---

## 7.3 USER GROUP INTERACTION PATTERNS

### 7.3.1 Identified User Groups

The system serves three distinct user groups, none of which require a graphical user interface:

| User Group | Role | Interaction Method | Interface Type |
|------------|------|-------------------|----------------|
| **API Consumers** | Developers integrating the service | RESTful API calls via HTTP clients | Programmatic |
| **Batch Processing Users** | Data operations teams | CSV file uploads via API endpoint | Programmatic |
| **System Administrators** | Deployment and monitoring | CLI tools, container orchestration | Programmatic |

### 7.3.2 API Consumer Interaction Flow

```mermaid
flowchart LR
    subgraph Developer["API Consumer (Developer)"]
        CODE["Application Code"]
        LIB["HTTP Client Library<br/>(requests, axios, fetch)"]
    end
    
    subgraph Service["Address Geocoding Service"]
        API["REST API<br/>Flask Routes"]
    end
    
    CODE --> LIB
    LIB -->|"HTTP POST<br/>JSON payload"| API
    API -->|"HTTP 200<br/>JSON response"| LIB
    LIB --> CODE
```

### 7.3.3 Batch Processing User Interaction Flow

```mermaid
flowchart LR
    subgraph DataOps["Batch Processing User"]
        CSV["CSV File<br/>RFC-4180 Format"]
        SCRIPT["Automation Script<br/>(Python, Shell)"]
    end
    
    subgraph Service["Address Geocoding Service"]
        UPLOAD["/api/upload<br/>Endpoint"]
    end
    
    CSV --> SCRIPT
    SCRIPT -->|"HTTP POST<br/>multipart/form-data"| UPLOAD
    UPLOAD -->|"HTTP 200<br/>JSON batch results"| SCRIPT
```

### 7.3.4 System Administrator Interaction

| Administration Task | Tool | Interface |
|---------------------|------|-----------|
| Service deployment | Docker, Kubernetes | CLI/YAML manifests |
| Health monitoring | `/health`, `/ready` endpoints | HTTP probes |
| Log inspection | Container logs | CLI (`docker logs`) |
| Configuration | Environment variables | Shell/deployment config |
| Performance metrics | Prometheus, Grafana | Web dashboards (external) |

---

## 7.4 CLIENT APPLICATION GUIDELINES

### 7.4.1 Recommended Client Technologies

Since the Address Geocoding Service is a backend API, client applications can be built using any technology that supports HTTP/JSON:

| Platform | Recommended Libraries | Example Use Case |
|----------|----------------------|------------------|
| **Web (JavaScript)** | `fetch`, `axios`, `ky` | Browser-based geocoding forms |
| **Python** | `requests`, `httpx`, `aiohttp` | Data processing pipelines |
| **Node.js** | `node-fetch`, `axios`, `got` | Server-side integrations |
| **Mobile (iOS)** | `URLSession`, `Alamofire` | Location-based apps |
| **Mobile (Android)** | `OkHttp`, `Retrofit` | Location-based apps |
| **CLI** | `curl`, `httpie` | Scripting and testing |

### 7.4.2 Request/Response Schema Reference

#### Single Address Request

```
POST /api/address
Content-Type: application/json

{
  "address": "3505 Wittmer Rd, Mansfield, OH, 44903"
}
```

#### Success Response Schema

```
{
  "success": true,
  "data": {
    "original": "3505 Wittmer Rd, Mansfield, OH, 44903",
    "parsed": {
      "street": "3505 Wittmer Rd",
      "city": "Mansfield",
      "state": "OH",
      "zip": "44903"
    },
    "normalized": {
      "street_norm": "3505 Wittmer Rd",
      "city_norm": "Mansfield",
      "state_norm": "OH",
      "zip5": "44903",
      "zip4": null
    },
    "geocoded": {
      "latitude": 40.7589,
      "longitude": -82.5156,
      "provider": "census",
      "confidence": 0.95,
      "match_type": "rooftop"
    }
  }
}
```

#### Error Response Schema

```
{
  "success": false,
  "error": {
    "row_index": null,
    "raw_value": "Invalid Address String",
    "error_type": "parse_error",
    "message": "Unable to extract address components",
    "stage": "parsing"
  }
}
```

---

## 7.5 DESIGN RATIONALE

### 7.5.1 Why No User Interface

The absence of a graphical user interface is an intentional architectural decision based on the system's purpose and constraints:

| Design Factor | Rationale |
|---------------|-----------|
| **Microservice Architecture** | Single-purpose services focus on doing one thing well; UI would add unnecessary complexity |
| **Integration-First Design** | Designed for programmatic consumption by other systems, not direct human interaction |
| **Scalability** | Stateless API enables horizontal scaling without session management overhead |
| **Flexibility** | Client applications can build their own UI experiences tailored to their specific needs |
| **Separation of Concerns** | UI development is decoupled from backend service, allowing independent evolution |

### 7.5.2 Constraint Alignment

The UI-less design aligns with documented system constraints:

| Constraint | Description | UI Impact |
|------------|-------------|-----------|
| **C-001** | No authentication required | No login screens needed |
| **C-002** | Stateless operation | No session-based UI state |
| **C-003** | JSON-only responses | No HTML rendering required |
| **C-005** | Independent microservice | No frontend dependencies |

### 7.5.3 Client Application Responsibility

The responsibility for user interface design falls to the consuming applications:

```mermaid
flowchart TB
    subgraph ClientResponsibility["Client Application Responsibility"]
        UI["User Interface<br/>Design & Implementation"]
        UX["User Experience<br/>Design"]
        FORMS["Input Forms &<br/>Validation"]
        DISPLAY["Result Display &<br/>Visualization"]
    end
    
    subgraph ServiceResponsibility["Address Geocoding Service Responsibility"]
        API["REST API<br/>Endpoints"]
        PROCESS["Address<br/>Processing"]
        GEOCODE["Geocoding<br/>Integration"]
        ERRORS["Error<br/>Handling"]
    end
    
    UI --> API
    FORMS --> API
    API --> PROCESS
    PROCESS --> GEOCODE
    API --> DISPLAY
    ERRORS --> DISPLAY
```

---

## 7.6 EXTERNAL UI INTEGRATION CONSIDERATIONS

### 7.6.1 CORS Configuration

For web-based client applications that need browser-based access to the API, Cross-Origin Resource Sharing (CORS) configuration may be required:

| Configuration | Recommended Setting | Purpose |
|---------------|---------------------|---------|
| `Access-Control-Allow-Origin` | Configured per deployment | Allow specific domains |
| `Access-Control-Allow-Methods` | `GET, POST, OPTIONS` | Permitted HTTP methods |
| `Access-Control-Allow-Headers` | `Content-Type` | Required request headers |

### 7.6.2 API Documentation for UI Developers

Client application developers building user interfaces should reference:

| Documentation | Purpose |
|---------------|---------|
| API endpoint specifications | Understand request/response formats |
| Error type classifications | Display appropriate user-facing messages |
| Rate limiting guidelines | Implement client-side throttling |
| Response time expectations | Set appropriate loading indicators |

### 7.6.3 Suggested Client UI Patterns

For client applications building user interfaces, the following patterns are recommended:

| UI Pattern | Description | API Endpoint |
|------------|-------------|--------------|
| **Single Address Form** | Input field with submit button | `POST /api/address` |
| **Batch Upload Interface** | File picker with drag-and-drop | `POST /api/upload` |
| **Results Table** | Tabular display of processed addresses | Response parsing |
| **Map Visualization** | Plot geocoded coordinates on map | `latitude`, `longitude` fields |
| **Error Display** | User-friendly error messages | `error_type`, `message` fields |

---

## 7.7 MONITORING AND OBSERVABILITY INTERFACES

### 7.7.1 Health Check Endpoints

While not a graphical UI, the service exposes health endpoints that can integrate with external monitoring dashboards:

| Endpoint | Purpose | Integration |
|----------|---------|-------------|
| `/health` | Liveness probe | Kubernetes, Docker health checks |
| `/ready` | Readiness probe | Load balancer health checks |

### 7.7.2 External Monitoring Integration

```mermaid
flowchart LR
    subgraph Service["Address Geocoding Service"]
        HEALTH["/health"]
        READY["/ready"]
        LOGS["Structured Logs<br/>(JSON)"]
    end
    
    subgraph Monitoring["External Monitoring (Has UI)"]
        K8S["Kubernetes<br/>Dashboard"]
        PROM["Prometheus<br/>+ Grafana"]
        LOG["Log Aggregator<br/>(ELK, Splunk)"]
    end
    
    HEALTH --> K8S
    READY --> K8S
    HEALTH --> PROM
    LOGS --> LOG
```

---

## 7.8 SUMMARY

The Address Geocoding Service is a **backend-only REST API microservice** that intentionally excludes a graphical user interface. This design decision:

1. **Aligns with microservice principles** — Single responsibility focused on address processing
2. **Enables integration flexibility** — Any HTTP-capable client can consume the API
3. **Supports scalability** — Stateless design without UI session management
4. **Decouples concerns** — Frontend development is independent of backend service

Client applications are responsible for building their own user interfaces that consume the REST API endpoints, using the request/response schemas documented in Section 6.3 Integration Architecture.

---

## 7.9 REFERENCES

#### Technical Specification Sections

- `1.2 System Overview` — System architecture classification, integration context, high-level component diagram
- `1.3 Scope` — In-scope features, user groups covered, explicitly excluded features
- `3.7 Technology Stack Summary` — Complete technology stack confirming no frontend frameworks
- `5.2 COMPONENT DETAILS` — Component responsibilities and Flask routes implementation
- `6.3 Integration Architecture` — REST API endpoint specifications, request/response schemas

#### Repository Files

- `geoaddress-50-csv.csv` — Sample address data file (50 Ohio addresses); confirms data-focused use case without UI requirements

#### Planned Source Files (Flask Implementation)

- `app/api/routes.py` — Flask route definitions for REST API endpoints
- `app/api/schemas.py` — Request/response schema validation
- `app/services/parser.py` — Address parsing service
- `app/services/validator.py` — Address validation service
- `app/services/normalizer.py` — Data normalization service
- `app/services/geocoder.py` — Geocoding provider integration
- `app/utils/csv_handler.py` — CSV file upload processing
- `app/utils/error_handler.py` — Structured error reporting

# 8. Infrastructure

## 8.1 DEPLOYMENT ENVIRONMENT

### 8.1.1 Target Environment Assessment

#### 8.1.1.1 Environment Type and Platform

The Address Geocoding Service operates on **Google Cloud Platform (GCP)** as a fully managed serverless deployment using Cloud Run. This platform selection supports the stateless microservice architecture while providing automatic scaling, high availability, and cost optimization through pay-per-use billing.

| Attribute | Value | Evidence Source |
|-----------|-------|-----------------|
| Cloud Provider | Google Cloud Platform (GCP) | `/app/.github/workflows/deploy-job.yml` |
| Primary Service | Cloud Run Jobs | `gcloud run jobs deploy` command |
| Region | `us-east1` | `ARTIFACTORY_REGION` in `/app/Makefile` |
| Container Registry | Google Artifact Registry | `us-east1-docker.pkg.dev` |
| Project Identifier | `blitzy-platform-stage` | `PROJECT_ID_DEV` in Makefile |

#### 8.1.1.2 Geographic Distribution

| Distribution Aspect | Configuration | Rationale |
|---------------------|---------------|-----------|
| Primary Region | `us-east1` | Low latency for US-based clients |
| Container Registry Region | `us-east1` | Co-located with compute for zero egress costs |
| Multi-Region Support | Not Configured (Phase 1) | Single region sufficient for initial deployment |

#### 8.1.1.3 Resource Requirements

The Flask application follows a resource allocation strategy optimized for I/O-bound geocoding operations:

| Resource | Development | Staging | Production |
|----------|-------------|---------|------------|
| CPU Request | 0.1 core | 0.25 core | 0.25 core |
| CPU Limit | 0.5 core | 0.5 core | 1.0 core |
| Memory Request | 128 MB | 256 MB | 256 MB |
| Memory Limit | 256 MB | 512 MB | 512 MB |
| Ephemeral Storage | 50 MB | 100 MB | 500 MB |

#### 8.1.1.4 Compliance and Regulatory Considerations

| Compliance Area | Status | Implementation |
|-----------------|--------|----------------|
| Data Residency | US Region | Data processed within `us-east1` |
| PII Protection | Implemented | Stateless design, no persistent address storage |
| Transport Security | TLS 1.2+ | Managed by Cloud Run ingress |
| Audit Logging | Enabled | Cloud Audit Logs integration |

### 8.1.2 Environment Management

#### 8.1.2.1 Infrastructure as Code Approach

The infrastructure configuration follows a declarative approach using multiple configuration sources:

| Configuration Type | Tool | File Location |
|--------------------|------|---------------|
| Container Build | Dockerfile | `/app/Dockerfile` |
| Build Automation | GNU Make | `/app/Makefile` |
| CI/CD Pipeline | GitHub Actions | `/app/.github/workflows/deploy-job.yml` |
| Code Quality | Pre-commit | `/app/.pre-commit-config.yaml` |
| Dependencies | pip | `/app/requirements.txt` |

#### 8.1.2.2 Configuration Management Strategy

Environment-specific configuration is managed through GitHub repository variables and secrets:

**GitHub Secrets (Sensitive Credentials):**

| Secret Name | Purpose | Security Level |
|-------------|---------|----------------|
| `ANTHROPIC_API_KEY` | Claude AI API access | High |
| `OPENAI_API_KEY` | OpenAI API access | High |
| `GOOGLE_API_KEY` | Google AI API access | High |
| `VOYAGE_API_KEY` | Voyage embeddings API | High |
| `NEO4J_PASSWORD` | Graph database access | High |
| `GOOGLE_MAPS_API_KEY` | Geocoding provider | High |
| `SMARTYSTREETS_AUTH_TOKEN` | Geocoding provider | High |

**GitHub Variables (Non-Sensitive Configuration):**

| Variable | Purpose | Example Value |
|----------|---------|---------------|
| `CPU` | Container CPU allocation | `1` |
| `MEMORY` | Container memory allocation | `512Mi` |
| `TIMEOUT` | Task execution timeout | `3600` |
| `MAX_RETRIES` | Retry policy | `3` |
| `VPC_CONNECTOR_STAGE` | Network connectivity | `projects/.../connectors/...` |
| `VPC_EGRESS` | Network egress policy | `all-traffic` |

#### 8.1.2.3 Environment Promotion Strategy

```mermaid
flowchart LR
    subgraph Development["Development Environment"]
        DEV_LOCAL["Local Development<br/>Flask dev server"]
        DEV_DOCKER["Local Docker<br/>docker-compose"]
    end
    
    subgraph QA["QA Environment"]
        QA_TRIGGER["Push to qa branch"]
        QA_DEPLOY["Cloud Run Jobs<br/>blitzy-platform-stage"]
    end
    
    subgraph Production["Production Environment"]
        PROD_APPROVAL["Manual Approval"]
        PROD_DEPLOY["Cloud Run Jobs<br/>Production Project"]
    end
    
    DEV_LOCAL --> DEV_DOCKER
    DEV_DOCKER --> QA_TRIGGER
    QA_TRIGGER --> QA_DEPLOY
    QA_DEPLOY --> PROD_APPROVAL
    PROD_APPROVAL --> PROD_DEPLOY
```

| Environment | Trigger | Deployment Target | Approval Required |
|-------------|---------|-------------------|-------------------|
| Development | Local execution | localhost:8000 | No |
| QA/Staging | Push to `qa` branch | `blitzy-platform-stage` | No (automatic) |
| Production | Manual promotion | Production project | Yes |

#### 8.1.2.4 Backup and Disaster Recovery

Given the stateless architecture (Constraint C-001) with no persistent data storage (Constraint C-002), disaster recovery focuses on service availability rather than data recovery:

| Recovery Scenario | Strategy | RTO Target | RPO |
|-------------------|----------|------------|-----|
| Container Failure | Auto-restart via Cloud Run | < 1 minute | N/A (stateless) |
| Region Failure | Cross-region failover | < 15 minutes | N/A (stateless) |
| Provider API Failure | Automatic provider fallback | Immediate | N/A |
| Complete Outage | Redeploy from CI/CD | < 30 minutes | N/A |
| Configuration Loss | GitHub repository restoration | < 1 hour | Last commit |

---

## 8.2 CLOUD SERVICES

### 8.2.1 Cloud Provider Selection

Google Cloud Platform was selected as the primary cloud provider based on the following criteria:

| Selection Criterion | GCP Capability | Alignment with Requirements |
|---------------------|----------------|----------------------------|
| Serverless Compute | Cloud Run | Supports containerized Flask applications |
| Container Registry | Artifact Registry | Unified artifact management |
| CI/CD Integration | Cloud Build compatibility | GitHub Actions integration |
| Network Services | VPC Connector | Secure internal connectivity |
| Event Messaging | Cloud Pub/Sub | Asynchronous event handling |
| Object Storage | Cloud Storage | Temporary file processing |

### 8.2.2 Core GCP Services

#### 8.2.2.1 Primary Services Configuration

| Service | Purpose | Configuration | Evidence |
|---------|---------|---------------|----------|
| Cloud Run Jobs | Application execution | Serverless container execution | `gcloud run jobs deploy` |
| Artifact Registry | Docker image storage | `us-east1-docker.pkg.dev` | `/app/Makefile` |
| Cloud Storage | File storage | GCS buckets for uploads | `GCS_BUCKET_NAME` env var |
| Cloud Pub/Sub | Event messaging | Platform events topic | `PLATFORM_EVENTS_TOPIC` env var |
| VPC Connector | Network connectivity | Private network access | `--vpc-connector` flag |
| IAM | Identity management | Service account authentication | `--service-account` flag |

#### 8.2.2.2 Service Dependencies

```mermaid
flowchart TB
    subgraph GCP["Google Cloud Platform"]
        subgraph Compute["Compute Layer"]
            CLOUDRUN["Cloud Run Jobs<br/>Container Execution"]
        end
        
        subgraph Storage["Storage Layer"]
            AR["Artifact Registry<br/>Docker Images"]
            GCS["Cloud Storage<br/>File Uploads"]
        end
        
        subgraph Networking["Network Layer"]
            VPC["VPC Connector<br/>Private Network"]
            IAM["IAM<br/>Service Accounts"]
        end
        
        subgraph Messaging["Messaging Layer"]
            PUBSUB["Cloud Pub/Sub<br/>Events"]
        end
    end
    
    subgraph External["External Services"]
        NEO4J["Neo4j<br/>Graph Database"]
        GEOCODING["Geocoding APIs<br/>Census, Nominatim, Google"]
        LANGSMITH["LangSmith<br/>LLM Tracing"]
    end
    
    AR --> CLOUDRUN
    CLOUDRUN --> GCS
    CLOUDRUN --> PUBSUB
    CLOUDRUN --> VPC
    VPC --> NEO4J
    CLOUDRUN --> GEOCODING
    CLOUDRUN --> LANGSMITH
    IAM --> CLOUDRUN
```

### 8.2.3 High Availability Design

| HA Mechanism | Implementation | Benefit |
|--------------|----------------|---------|
| Managed Infrastructure | Cloud Run fully managed | No server maintenance |
| Automatic Scaling | Scale to zero and up | Cost efficiency, demand handling |
| Health Monitoring | Built-in health checks | Automatic restart on failure |
| Load Balancing | Cloud Run ingress | Traffic distribution |
| Regional Deployment | `us-east1` | Low latency, data residency |

### 8.2.4 External Service Integration

The service integrates with multiple external APIs for geocoding functionality:

| External Service | Authentication | Protocol | Purpose |
|------------------|----------------|----------|---------|
| US Census Geocoder | None | HTTPS/REST | Free government geocoding |
| Nominatim (OSM) | User-Agent header | HTTPS/REST | Open-source geocoding fallback |
| Google Maps API | API Key | HTTPS/REST | Commercial geocoding |
| SmartyStreets | Auth ID + Token | HTTPS/REST | Commercial geocoding |
| Neo4j | Username/Password | Bolt/HTTPS | Graph database (when configured) |
| LangSmith | API Key | HTTPS | LLM tracing and monitoring |

---

## 8.3 CONTAINERIZATION

### 8.3.1 Container Platform Selection

Docker is the containerization platform, providing consistent deployment across development and production environments.

| Attribute | Value | Rationale |
|-----------|-------|-----------|
| Container Runtime | Docker | Industry standard, GCP compatibility |
| Build System | Docker BuildKit | Enhanced build performance |
| Registry | Google Artifact Registry | Native GCP integration |

### 8.3.2 Base Image Strategy

#### 8.3.2.1 Production Base Image Configuration

The production Dockerfile uses Ubuntu 24.04 as the base image with Python 3.12:

| Component | Version | Source |
|-----------|---------|--------|
| Base OS | Ubuntu 24.04 | `ubuntu:24.04` |
| Python Runtime | Python 3.12 | deadsnakes PPA |
| Node.js | Node.js 20 LTS | NodeSource repository |
| npm | 11.1.0 | npm upgrade |

**Dockerfile Structure** (from `/app/Dockerfile`):

```mermaid
flowchart TB
    subgraph BaseLayer["Base Layer"]
        UBUNTU["Ubuntu 24.04<br/>Base Image"]
    end
    
    subgraph SystemLayer["System Dependencies"]
        PAM["PAM Security<br/>Updates"]
        PYTHON["Python 3.12<br/>deadsnakes PPA"]
        NODE["Node.js 20 LTS<br/>NodeSource"]
    end
    
    subgraph SecurityLayer["Security Hardening"]
        SETUPTOOLS["setuptools >= 70.0.0<br/>Vulnerability Fix"]
        PIP["pip 25.3<br/>Latest Secure Version"]
    end
    
    subgraph ApplicationLayer["Application Layer"]
        VENV["Python Virtual<br/>Environment"]
        DEPS["Application<br/>Dependencies"]
        APP["Flask<br/>Application"]
    end
    
    UBUNTU --> PAM
    PAM --> PYTHON
    PYTHON --> NODE
    NODE --> SETUPTOOLS
    SETUPTOOLS --> PIP
    PIP --> VENV
    VENV --> DEPS
    DEPS --> APP
```

#### 8.3.2.2 Security Hardening Measures

| Security Measure | Implementation | Evidence |
|------------------|----------------|----------|
| PAM Updates | Upgrade vulnerable PAM packages | Dockerfile `apt-get upgrade` |
| setuptools Fix | Upgrade to ≥70.0.0 | Addresses known vulnerabilities |
| pip Upgrade | Version 25.3 | Latest secure release |
| Build Secrets | Docker BuildKit secrets | `--secret id=google_credentials` |

### 8.3.3 Image Versioning and Tagging

#### 8.3.3.1 Image Naming Convention

The container image follows a structured naming convention:

```
${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}
```

**Example:**
```
us-east1-docker.pkg.dev/blitzy-platform-stage/gcf-artifacts/address-geocoding-service:latest
```

| Component | Value | Source |
|-----------|-------|--------|
| Region | `us-east1` | `ARTIFACTORY_REGION` |
| Project ID | `blitzy-platform-stage` | `PROJECT_ID_DEV` |
| Repository | `gcf-artifacts` | `REPOSITORY` |
| Image Name | Service-specific | `IMAGE_NAME` |
| Tag | `latest` or commit SHA | Build pipeline |

#### 8.3.3.2 Tagging Strategy

| Tag Type | Format | Usage |
|----------|--------|-------|
| Latest | `latest` | Most recent successful build |
| Commit SHA | `abc1234` | Immutable version reference |
| Semantic Version | `v1.0.0` | Release versions (future) |

### 8.3.4 Build Optimization

#### 8.3.4.1 Docker Build Optimizations

| Optimization | Implementation | Benefit |
|--------------|----------------|---------|
| BuildKit | `DOCKER_BUILDKIT=1` | Parallel builds, caching |
| Layer Caching | Dependencies before code | Faster rebuilds |
| Multi-stage Builds | Build-time vs runtime | Smaller final image |
| .dockerignore | Exclude unnecessary files | Faster context transfer |

#### 8.3.4.2 .dockerignore Configuration

Files excluded from Docker build context (from `/app/.dockerignore`):

| Pattern | Purpose |
|---------|---------|
| `.git` | Version control history |
| `.env` | Local environment files |
| `__pycache__` | Python bytecode |
| `*.pyc, *.pyo, *.pyd` | Compiled Python |
| `env/, venv/, .venv/` | Virtual environments |
| `.gitignore` | Git configuration |

### 8.3.5 Container Security Scanning

| Security Control | Implementation | Frequency |
|------------------|----------------|-----------|
| Base Image Scanning | Artifact Analysis API | On push |
| Dependency Scanning | Dependabot/Snyk | Continuous |
| Vulnerability Alerts | GitHub Security | Automatic |
| Image Signature | Not configured (Phase 2) | Future |

---

## 8.4 ORCHESTRATION

### 8.4.1 Orchestration Platform Selection

The system uses **Google Cloud Run Jobs** as the orchestration platform, providing serverless container execution without requiring Kubernetes cluster management.

| Attribute | Cloud Run Jobs | Traditional Kubernetes |
|-----------|----------------|------------------------|
| Management Overhead | None (fully managed) | Cluster administration |
| Scaling | Automatic (0 to N) | Manual/HPA configuration |
| Cost Model | Pay-per-execution | Always-on cluster costs |
| Complexity | Low | High |

### 8.4.2 Cloud Run Jobs Architecture

```mermaid
flowchart TB
    subgraph Trigger["Job Triggers"]
        CICD["CI/CD Pipeline<br/>GitHub Actions"]
        SCHEDULER["Cloud Scheduler<br/>(Optional)"]
        MANUAL["Manual Execution<br/>gcloud CLI"]
    end
    
    subgraph CloudRun["Cloud Run Jobs"]
        JOB["Job Definition<br/>address-geocoding-job"]
        EXEC["Job Execution<br/>Task Instance"]
        CONTAINER["Container<br/>Flask Application"]
    end
    
    subgraph Config["Configuration"]
        CPU["CPU Allocation<br/>vars.CPU"]
        MEMORY["Memory Allocation<br/>vars.MEMORY"]
        TIMEOUT["Task Timeout<br/>vars.TIMEOUT"]
        RETRIES["Max Retries<br/>vars.MAX_RETRIES"]
    end
    
    CICD --> JOB
    SCHEDULER --> JOB
    MANUAL --> JOB
    JOB --> EXEC
    EXEC --> CONTAINER
    CPU --> EXEC
    MEMORY --> EXEC
    TIMEOUT --> EXEC
    RETRIES --> EXEC
```

### 8.4.3 Service Deployment Configuration

#### 8.4.3.1 Cloud Run Job Parameters

| Parameter | Source | Description |
|-----------|--------|-------------|
| `--cpu` | `${{ vars.CPU }}` | CPU cores allocated |
| `--memory` | `${{ vars.MEMORY }}` | Memory allocation |
| `--task-timeout` | `${{ vars.TIMEOUT }}` | Maximum execution time |
| `--max-retries` | `${{ vars.MAX_RETRIES }}` | Retry policy |
| `--vpc-connector` | `${{ vars.VPC_CONNECTOR_STAGE }}` | Network connectivity |
| `--vpc-egress` | `${{ vars.VPC_EGRESS }}` | Egress policy |
| `--service-account` | Configured SA | IAM identity |

#### 8.4.3.2 Environment Variables Injection

Environment variables are injected at deployment time using the `--set-env-vars` and `--set-secrets` flags:

| Variable Category | Injection Method | Example |
|-------------------|------------------|---------|
| API Keys | `--set-secrets` | `ANTHROPIC_API_KEY=...` |
| Database Credentials | `--set-secrets` | `NEO4J_PASSWORD=...` |
| Configuration | `--set-env-vars` | `GEOCODING_PROVIDER=nominatim` |
| Tracing | `--set-env-vars` | `LANGSMITH_TRACING=true` |

### 8.4.4 Auto-Scaling Configuration

For Cloud Run Services (when deployed as a web service), the following scaling parameters apply:

| Metric | Scale Out Threshold | Scale In Threshold | Cooldown |
|--------|---------------------|--------------------| ---------|
| CPU Utilization | > 70% | < 30% | 300s (out), 600s (in) |
| Request Queue Depth | > 100 pending | N/A | 120s |
| Memory Utilization | > 80% | N/A | 300s |

#### 8.4.4.1 Scaling Limits

| Parameter | Minimum | Maximum | Rationale |
|-----------|---------|---------|-----------|
| Container Instances | 2 | 20 | High availability; cost control |
| Gunicorn Workers | 3 | 9 | Based on CPU cores (2n+1) |
| Memory per Instance | 256 MB | 1 GB | Flask application footprint |

### 8.4.5 Resource Allocation Policies

| Resource | Request | Limit | Allocation Strategy |
|----------|---------|-------|---------------------|
| CPU | 0.25 cores | 1.0 core | I/O-bound workload |
| Memory | 256 MB | 512 MB | Flask + Gunicorn overhead |
| Ephemeral Storage | 100 MB | 500 MB | Temporary CSV storage |

---

## 8.5 CI/CD PIPELINE

### 8.5.1 Build Pipeline

#### 8.5.1.1 Pipeline Overview

```mermaid
flowchart TB
    subgraph Triggers["Pipeline Triggers"]
        PUSH["Push to qa branch"]
    end
    
    subgraph Concurrency["Concurrency Control"]
        GROUP["Group: qa-deployments<br/>Cancel in-progress: true"]
    end
    
    subgraph BuildStages["Build Stages"]
        CHECKOUT["Checkout Code<br/>actions/checkout@v4"]
        AUTH["GCP Authentication<br/>google-github-actions/auth@v1"]
        SETUP["Setup Cloud SDK<br/>google-github-actions/setup-gcloud@v2"]
        DOCKER_CONFIG["Configure Docker<br/>gcloud auth configure-docker"]
        BUILD["Build Image<br/>make build"]
        TAG["Tag Image<br/>docker tag :commit-sha"]
        PUSH_IMG["Push Image<br/>docker push"]
    end
    
    subgraph DeployStages["Deploy Stages"]
        INSTALL["Install Deploy Utils<br/>make install-deployment-utils"]
        DEPLOY["Deploy Job<br/>gcloud run jobs deploy"]
    end
    
    subgraph Notification["Notification"]
        SLACK["Slack Notification<br/>slackapi/slack-github-action@v1.24.0"]
    end
    
    PUSH --> GROUP
    GROUP --> CHECKOUT
    CHECKOUT --> AUTH
    AUTH --> SETUP
    SETUP --> DOCKER_CONFIG
    DOCKER_CONFIG --> BUILD
    BUILD --> TAG
    TAG --> PUSH_IMG
    PUSH_IMG --> INSTALL
    INSTALL --> DEPLOY
    DEPLOY --> SLACK
```

#### 8.5.1.2 Source Control Triggers

| Trigger | Branch | Action | Concurrency |
|---------|--------|--------|-------------|
| Push | `qa` | Full pipeline | Cancel in-progress |
| Pull Request | `main` | Quality gates only | Allow concurrent |

**GitHub Actions Workflow Configuration:**
```yaml
on:
  push:
    branches:
      - qa
concurrency:
  group: qa-deployments
  cancel-in-progress: true
```

#### 8.5.1.3 Build Environment Requirements

| Requirement | Implementation | Version |
|-------------|----------------|---------|
| Runner | GitHub-hosted | `ubuntu-latest` |
| Docker | Pre-installed | Latest |
| Python | Actions setup | 3.12 |
| gcloud CLI | google-github-actions | v2 |

#### 8.5.1.4 Dependency Management

| Dependency Type | File | Management Tool |
|-----------------|------|-----------------|
| Python Runtime | `requirements.txt` | pip |
| Internal Packages | Private Artifact Registry | pip with extra-index-url |
| Pre-commit Hooks | `.pre-commit-config.yaml` | pre-commit |
| System Dependencies | `Dockerfile` | apt-get |

**Internal Package Configuration** (from `/app/requirements.txt`):
```
--extra-index-url https://us-east1-python.pkg.dev/blitzy-platform-stage/python-us-east1/simple/
blitzy-platform-shared==0.0.485
```

#### 8.5.1.5 Artifact Generation and Storage

| Artifact | Storage Location | Retention |
|----------|------------------|-----------|
| Docker Image | Artifact Registry | Cleanup policy |
| Build Logs | GitHub Actions | 90 days |
| Test Reports | GitHub Actions | 90 days |

### 8.5.2 Quality Gates

#### 8.5.2.1 Pre-commit Hooks

Pre-commit hooks enforce code quality before commits (from `/app/.pre-commit-config.yaml`):

| Hook | Version | Purpose | Configuration |
|------|---------|---------|---------------|
| pre-commit-hooks | v4.5.0 | Trailing whitespace, EOF, YAML | Default |
| black | 24.3.0 | Code formatting | line-length=120 |
| isort | 5.13.2 | Import sorting | profile=black |
| language-formatters | v2.12.0 | YAML formatting | Default |

#### 8.5.2.2 CI Quality Gates

| Stage | Tool | Success Criteria | Duration |
|-------|------|------------------|----------|
| Lint Check | Black, Flake8, isort | Zero violations | < 1 min |
| Type Check | MyPy | Zero type errors | < 2 min |
| Unit Tests | pytest | 100% pass, ≥90% coverage | < 5 min |
| Docker Build | Docker | Image builds successfully | < 3 min |
| Deploy Staging | gcloud | Health checks pass | < 5 min |
| Smoke Tests | pytest (integration) | All endpoints respond | < 2 min |
| Deploy Production | gcloud | Manual approval + health OK | < 5 min |

### 8.5.3 Deployment Pipeline

#### 8.5.3.1 Deployment Strategy

The system uses a **rolling deployment** strategy for Cloud Run Jobs:

| Strategy Aspect | Implementation |
|-----------------|----------------|
| Deployment Type | Rolling update |
| Traffic Migration | Instant (job execution) |
| Rollback Method | Redeploy previous image |
| Health Verification | Job execution success |

#### 8.5.3.2 Environment Promotion Workflow

```mermaid
flowchart LR
    subgraph Development["Development"]
        DEV_CODE["Code Changes"]
        DEV_TEST["Local Testing"]
    end
    
    subgraph QA["QA Environment"]
        QA_PUSH["Push to qa"]
        QA_BUILD["Build & Deploy"]
        QA_VERIFY["Verification"]
    end
    
    subgraph Production["Production"]
        PROD_APPROVAL["Manual Approval"]
        PROD_DEPLOY["Production Deploy"]
        PROD_MONITOR["Monitoring"]
    end
    
    DEV_CODE --> DEV_TEST
    DEV_TEST --> QA_PUSH
    QA_PUSH --> QA_BUILD
    QA_BUILD --> QA_VERIFY
    QA_VERIFY --> PROD_APPROVAL
    PROD_APPROVAL --> PROD_DEPLOY
    PROD_DEPLOY --> PROD_MONITOR
```

#### 8.5.3.3 Rollback Procedures

| Scenario | Rollback Method | Time to Recovery |
|----------|-----------------|------------------|
| Failed Deployment | Automatic (previous revision) | < 1 minute |
| Post-Deploy Issue | Manual redeploy | < 5 minutes |
| Configuration Error | Update env vars, redeploy | < 5 minutes |

#### 8.5.3.4 Post-Deployment Validation

| Validation | Method | Success Criteria |
|------------|--------|------------------|
| Health Check | `/health` endpoint | 200 OK response |
| Readiness Check | `/ready` endpoint | 200 OK response |
| Smoke Test | Sample request | Expected response |
| Log Verification | Cloud Logging | No error patterns |

#### 8.5.3.5 Release Management

| Release Activity | Tool | Responsibility |
|------------------|------|----------------|
| Version Tagging | Git tags | Development team |
| Change Documentation | GitHub releases | Development team |
| Deployment Notification | Slack webhook | Automated |
| Incident Communication | Team channels | On-call engineer |

### 8.5.4 Deployment Architecture Flow

```mermaid
flowchart LR
    subgraph Source["Source Control"]
        GIT["GitHub<br/>Repository"]
    end
    
    subgraph CI["CI/CD Platform"]
        GHA["GitHub<br/>Actions"]
    end
    
    subgraph Registry["Container Registry"]
        AR["Artifact Registry<br/>us-east1-docker.pkg.dev"]
    end
    
    subgraph Staging["Staging Environment"]
        S_JOB["Cloud Run Job<br/>Staging"]
    end
    
    subgraph Production["Production Environment"]
        P_JOB["Cloud Run Job<br/>Production"]
    end
    
    GIT -->|"Push to qa"| GHA
    GHA -->|"Build & Push"| AR
    AR -->|"Pull Image"| S_JOB
    S_JOB -->|"Manual Approval"| P_JOB
    AR -->|"Pull Image"| P_JOB
```

---

## 8.6 INFRASTRUCTURE MONITORING

### 8.6.1 Resource Monitoring Approach

#### 8.6.1.1 Monitoring Stack

| Component | Technology | Purpose |
|-----------|------------|---------|
| Application Logs | Cloud Logging | Centralized log aggregation |
| Metrics | Cloud Monitoring | Resource utilization |
| Tracing | LangSmith | LLM operation tracing |
| Alerts | Cloud Monitoring | Threshold-based alerting |

#### 8.6.1.2 Health Check Architecture

| Endpoint | Method | Purpose | Success Response |
|----------|--------|---------|------------------|
| `/health` | GET | Liveness check | 200 OK |
| `/ready` | GET | Readiness check | 200 OK |

**Health Probe Configuration:**

| Parameter | Liveness Probe | Readiness Probe |
|-----------|----------------|-----------------|
| Endpoint | `/health` | `/ready` |
| Initial Delay | 10 seconds | 15 seconds |
| Period | 15 seconds | 10 seconds |
| Timeout | 5 seconds | 5 seconds |
| Failure Threshold | 3 consecutive | 3 consecutive |

### 8.6.2 Performance Metrics Collection

#### 8.6.2.1 Request Metrics

| Metric Name | Type | Labels | Description |
|-------------|------|--------|-------------|
| `http_requests_total` | Counter | endpoint, method, status | Total HTTP requests |
| `http_request_duration_seconds` | Histogram | endpoint, method | Request latency |
| `http_request_errors_total` | Counter | endpoint, error_type | Request errors |
| `batch_size` | Histogram | endpoint | Batch request sizes |

#### 8.6.2.2 Processing Stage Metrics

| Metric Name | Type | Labels | Description |
|-------------|------|--------|-------------|
| `parse_duration_seconds` | Histogram | status | Address parsing time |
| `validation_duration_seconds` | Histogram | status | Validation time |
| `geocoding_duration_seconds` | Histogram | provider, status | Geocoding API time |

#### 8.6.2.3 System Resource Metrics

| Metric | Source | Threshold |
|--------|--------|-----------|
| CPU Utilization | Cloud Monitoring | > 70% warning |
| Memory Usage | Cloud Monitoring | > 80% warning |
| Container Instances | Cloud Run | Approaching max |
| Request Latency P95 | Cloud Monitoring | > 1000ms warning |

### 8.6.3 Alert Threshold Matrix

| Alert Name | Condition | Severity | Action |
|------------|-----------|----------|--------|
| High Error Rate | Error rate > 5% for 5 min | Critical | Page on-call |
| Elevated Latency | P95 latency > 1000ms for 5 min | Warning | Notify team |
| Availability Drop | Success rate < 99% for 5 min | Critical | Page on-call |
| Container Unhealthy | Health check failure × 3 | Critical | Auto-restart |
| High Memory Usage | Memory > 80% limit | Warning | Scale consideration |
| CPU Saturation | CPU > 70% sustained | Warning | Scale out trigger |

### 8.6.4 Cost Monitoring and Optimization

#### 8.6.4.1 Cost Tracking

| Service | Monitoring Method | Optimization Strategy |
|---------|-------------------|----------------------|
| Cloud Run | Billing reports | Right-size resources |
| Artifact Registry | Storage metrics | Cleanup policies |
| Network Egress | Billing reports | Co-locate resources |
| External APIs | Usage tracking | Provider fallback order |

#### 8.6.4.2 Cost Optimization Strategies

| Strategy | Implementation | Expected Savings |
|----------|----------------|------------------|
| Scale to Zero | Cloud Run default | 100% during idle |
| Right-sizing | CPU/Memory optimization | 20-40% |
| Committed Use Discounts | 1-year commitment | 17% |
| Provider Fallback | Free providers first | Variable |

### 8.6.5 Security Monitoring

| Security Monitor | Implementation | Frequency |
|------------------|----------------|-----------|
| Container Scanning | Artifact Analysis | On push |
| Access Logs | Cloud Audit Logs | Continuous |
| API Key Usage | Provider dashboards | Daily review |
| Dependency Vulnerabilities | Dependabot | Continuous |

### 8.6.6 Compliance Auditing

| Compliance Area | Audit Method | Frequency |
|-----------------|--------------|-----------|
| Access Controls | IAM policy review | Quarterly |
| Data Handling | Log analysis | Monthly |
| Security Patches | Dependency updates | Weekly |
| Configuration Drift | IaC validation | On deployment |

---

## 8.7 INFRASTRUCTURE COST ESTIMATES

### 8.7.1 GCP Service Costs

#### 8.7.1.1 Cloud Run Pricing

| Resource | Rate | Free Tier |
|----------|------|-----------|
| vCPU-second | $0.00002400 | 240,000/month |
| GiB-second | $0.00000250 | 450,000/month |
| Requests | $0.40/million | 2 million/month |

#### 8.7.1.2 Monthly Cost Estimates

| Usage Scenario | vCPU Hours | Memory (GiB) | Estimated Cost |
|----------------|------------|--------------|----------------|
| Light (Dev/Test) | 50 | 25 | $0.00 (free tier) |
| Moderate (QA) | 200 | 100 | $5-15 |
| Production | 500+ | 250+ | $25-75 |

### 8.7.2 Supporting Service Costs

| Service | Pricing Model | Estimated Monthly Cost |
|---------|---------------|------------------------|
| Artifact Registry | $0.10/GB storage | $1-5 |
| Cloud Storage | $0.020/GB | $1-10 |
| Cloud Pub/Sub | $40/TiB ingested | $1-5 |
| Cloud Build | $0.003/build-minute | $0-5 |
| Cloud Logging | First 50GB free | $0 (typical) |

### 8.7.3 External API Costs

| Provider | Pricing | Cost Optimization |
|----------|---------|-------------------|
| US Census | Free | Primary provider |
| Nominatim | Free (rate limited) | Secondary provider |
| Google Maps | $5/1000 requests | Fallback only |
| SmartyStreets | $0.01/lookup | Fallback only |

### 8.7.4 Total Cost Summary

| Environment | Monthly Estimate | Notes |
|-------------|------------------|-------|
| Development | $0-5 | Free tier coverage |
| QA/Staging | $10-30 | Light usage |
| Production | $50-150 | Moderate traffic |
| High Volume | $200-500+ | Heavy processing |

---

## 8.8 DISASTER RECOVERY

### 8.8.1 Recovery Strategy by Scenario

| Scenario | Detection | Recovery Approach | RTO Target |
|----------|-----------|-------------------|------------|
| Container failure | Health check failure | Auto-restart | < 1 minute |
| Node failure | Cloud Run monitoring | Automatic rerouting | < 30 seconds |
| Provider failure | HTTP error responses | Automatic fallback | Immediate |
| Region failure | External monitoring | Cross-region deploy | < 15 minutes |
| Complete outage | External monitoring | Redeploy from CI/CD | < 30 minutes |

### 8.8.2 Service Degradation Policies

| Condition | Degradation Level | User Impact | Recovery Action |
|-----------|-------------------|-------------|-----------------|
| All geocoding providers down | Partial service | Addresses parsed but not geocoded | Return with `geocoding_error` |
| High provider latency | Reduced throughput | Increased response times | Timeout after 10s |
| Rate limiting active | Throttled service | Some requests delayed | Exponential backoff |
| Memory pressure | Restricted batch size | Large batches rejected | Reduce max batch size |

### 8.8.3 Incident Response Flow

```mermaid
flowchart TB
    subgraph Detection["Incident Detection"]
        ALERT["Alert Triggered"]
        HEALTH_FAIL["Health Check Failure"]
        USER_REPORT["User Report"]
    end
    
    subgraph Classification["Classification"]
        CLASSIFY{{"Severity Assessment"}}
        SEV1["SEV1: Complete Outage"]
        SEV2["SEV2: Partial Degradation"]
        SEV3["SEV3: Minor Issue"]
    end
    
    subgraph AutoRecovery["Automatic Recovery"]
        AUTO_RESTART["Container Restart"]
        AUTO_FALLBACK["Provider Fallback"]
        AUTO_SCALE["Auto-Scale Out"]
    end
    
    subgraph ManualResponse["Manual Response"]
        ONCALL["Page On-Call"]
        INVESTIGATE["Investigate"]
        MITIGATE["Apply Fix"]
    end
    
    subgraph Resolution["Resolution"]
        VERIFY["Verify Recovery"]
        DOCUMENT["Document Incident"]
    end
    
    ALERT --> CLASSIFY
    HEALTH_FAIL --> CLASSIFY
    USER_REPORT --> CLASSIFY
    
    CLASSIFY --> SEV1
    CLASSIFY --> SEV2
    CLASSIFY --> SEV3
    
    SEV1 --> ONCALL
    SEV1 --> AUTO_RESTART
    
    SEV2 --> AUTO_FALLBACK
    SEV2 --> AUTO_SCALE
    
    SEV3 --> INVESTIGATE
    
    AUTO_RESTART --> VERIFY
    AUTO_FALLBACK --> VERIFY
    ONCALL --> INVESTIGATE
    INVESTIGATE --> MITIGATE
    MITIGATE --> VERIFY
    VERIFY --> DOCUMENT
```

---

## 8.9 REFERENCES

### 8.9.1 Repository Files Referenced

| File Path | Description |
|-----------|-------------|
| `/app/Dockerfile` | Container build specification with Ubuntu 24.04 base, Python 3.12, security hardening |
| `/app/.github/workflows/deploy-job.yml` | GitHub Actions CI/CD workflow for GCP Cloud Run deployment |
| `/app/Makefile` | Build targets, Docker image naming conventions, deployment utilities |
| `/app/requirements.txt` | Python dependencies including GCP libraries and internal packages |
| `/app/.dockerignore` | Docker build context exclusions |
| `/app/.pre-commit-config.yaml` | Pre-commit hooks for code quality enforcement |
| `/app/README.md` | Project overview and environment configuration |
| `/app/main.py` | Application entry point with environment variable definitions |

### 8.9.2 Technical Specification Sections Referenced

| Section | Content Used |
|---------|--------------|
| `3.6 Development & Deployment` | Development tools, containerization, CI/CD pipeline |
| `3.7 Technology Stack Summary` | Complete stack diagram, version requirements |
| `4.8 CI/CD PIPELINE WORKFLOW` | Pipeline stages, quality gates, deployment flow |
| `5.1 HIGH-LEVEL ARCHITECTURE` | System architecture, deployment stack |
| `5.4 CROSS-CUTTING CONCERNS` | Monitoring, logging, security, deployment architecture |
| `6.1 Core Services Architecture` | Scalability, resilience patterns, deployment configuration |
| `6.4 Security Architecture` | Security controls, TLS configuration, credential management |
| `6.5 Monitoring and Observability` | Health checks, metrics, alerting, incident response |

### 8.9.3 External Sources Consulted

| Source | Information Retrieved |
|--------|----------------------|
| Google Cloud Run Pricing | Free tier limits, per-resource pricing |
| Google Artifact Registry Pricing | Storage costs, egress pricing |
| Google Cloud Run Documentation | Jobs architecture, deployment configuration |

# 9. Appendices

## 9.1 ADDITIONAL TECHNICAL INFORMATION

This appendix provides supplementary technical details, reference tables, and configuration specifications that support the main technical specification document but were not fully captured in previous sections.

### 9.1.1 Sample Data Specification

#### 9.1.1.1 Test Data File Characteristics

The repository contains a sample data file `geoaddress-50-csv.csv` that serves as the canonical reference for input format requirements:

| Characteristic | Value |
|----------------|-------|
| File Name | `geoaddress-50-csv.csv` |
| Total Records | 50 Ohio addresses |
| Format | RFC-4180 compliant single-column CSV |
| Header | "address" |
| State Scope | All records use "OH" (Ohio) |

#### 9.1.1.2 ZIP Code Format Distribution

| ZIP Format | Record Count | Percentage |
|------------|--------------|------------|
| ZIP+4 (9-digit) | 48 | 96% |
| 5-digit ZIP | 2 | 4% |

#### 9.1.1.3 City Distribution in Sample Data

| City | Record Count | Percentage |
|------|--------------|------------|
| Mansfield | 25 | 50% |
| Butler | 15 | 30% |
| Lexington | 3 | 6% |
| Bellville | 3 | 6% |
| Ashland | 2 | 4% |
| Perrysville | 1 | 2% |
| Shiloh | 1 | 2% |

#### 9.1.1.4 Street Type Abbreviations in Sample

The sample data demonstrates the variety of street type abbreviations the system must handle:

| Abbreviation | Full Form | Example |
|--------------|-----------|---------|
| Rd | Road | "3505 Wittmer Rd" |
| St | Street | "123 Main St" |
| Ave | Avenue | "456 Oak Ave" |
| Dr | Drive | "789 Pine Dr" |
| Trl | Trail | "101 Forest Trl" |
| State Route | State Route | "2607 State Route 603" |

---

### 9.1.2 Validation Rule Reference

#### 9.1.2.1 Complete Validation Rule Catalog

| Rule ID | Field | Pattern/Criteria | Error Type | Stage |
|---------|-------|------------------|------------|-------|
| VR-001 | Street | Non-empty, length > 0 | `missing_component` | Validation |
| VR-002 | City | Non-empty, length > 0 | `missing_component` | Validation |
| VR-003 | State | Non-empty, length > 0 | `missing_component` | Validation |
| VR-004 | State | Valid U.S. two-letter code | `invalid_state` | Validation |
| VR-005 | ZIP | Non-empty, length > 0 | `missing_component` | Validation |
| VR-006 | ZIP | Pattern: `^\d{5}(-\d{4})?$` | `invalid_zip` | Validation |

#### 9.1.2.2 State Code Validation

The validation engine recognizes all 50 U.S. states plus territories and special jurisdictions:

| Category | Codes |
|----------|-------|
| Continental States | AL, AK, AZ, AR, CA, CO, CT, DE, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, OH, OK, OR, PA, RI, SC, SD, TN, TX, UT, VT, VA, WA, WV, WI, WY |
| District/Territories | DC, PR, VI, GU, AS, MP |

---

### 9.1.3 Error Type Catalog

#### 9.1.3.1 Complete Error Classification

```mermaid
flowchart TB
    subgraph ErrorTypes["Error Type Classification"]
        subgraph ParsingErrors["Parsing Stage"]
            E_PARSE["parse_error<br/>Unable to extract components"]
        end
        
        subgraph ValidationErrors["Validation Stage"]
            E_STATE["invalid_state<br/>Unrecognized state code"]
            E_ZIP["invalid_zip<br/>Malformed ZIP format"]
            E_MISSING["missing_component<br/>Required field absent"]
        end
        
        subgraph NormalizationErrors["Normalization Stage"]
            E_NORM["normalization_error<br/>Unable to normalize"]
        end
        
        subgraph GeocodingErrors["Geocoding Stage"]
            E_GEO["geocoding_error<br/>Provider API failure"]
            E_NOMATCH["geocoding_no_match<br/>Address not found"]
        end
    end
```

#### 9.1.3.2 Error Type Details

| Error Type | Stage | Description | User Action |
|------------|-------|-------------|-------------|
| `parse_error` | Parsing | Unable to extract address components from input | Verify address format follows "street, city, state, ZIP" pattern |
| `invalid_state` | Validation | Unrecognized state code | Use valid two-letter U.S. state abbreviation |
| `invalid_zip` | Validation | Malformed ZIP code format | Use 5-digit or ZIP+4 format |
| `missing_component` | Validation | Required field absent | Ensure all address components are provided |
| `normalization_error` | Normalization | Unable to normalize value | Check for special characters or encoding issues |
| `geocoding_error` | Geocoding | Provider API failure | Retry request; check provider status |
| `geocoding_no_match` | Geocoding | Address not found by provider | Verify address accuracy |

---

### 9.1.4 Geocoding Provider Configuration

#### 9.1.4.1 Provider Specifications

| Provider | Rate Limit | Timeout | Max Retries | Initial Backoff | Authentication |
|----------|------------|---------|-------------|-----------------|----------------|
| US Census | Moderate | 10s | 1 | 1s | None |
| Nominatim | 1 req/sec | 10s | 1 | 2s | User-Agent header |
| Google Maps | High | 5s | 2 | 0.5s | API Key |
| SmartyStreets | High | 5s | 2 | 0.5s | Auth ID + Token |

#### 9.1.4.2 Provider Fallback Sequence

```mermaid
flowchart LR
    subgraph FallbackChain["Provider Fallback Chain"]
        PRIMARY["US Census<br/>(Free Government)"]
        SECONDARY["Nominatim/OSM<br/>(Free Fallback)"]
        TERTIARY["Google Maps<br/>(Commercial)"]
    end
    
    PRIMARY -->|"Failure"| SECONDARY
    SECONDARY -->|"Failure"| TERTIARY
    TERTIARY -->|"Failure"| ERROR["Return<br/>geocoding_error"]
```

#### 9.1.4.3 Provider Comparison Matrix

| Provider | Cost | Rate Limit | Accuracy | U.S. Coverage |
|----------|------|------------|----------|---------------|
| US Census | Free | Moderate | Good | Excellent |
| Nominatim | Free | 1 req/sec | Good | Good |
| Google Maps | Paid | High | Excellent | Excellent |
| SmartyStreets | Paid | High | Excellent | Excellent (USPS data) |

---

### 9.1.5 Performance Time Budget

#### 9.1.5.1 Single Address Request Time Budget

| Stage | Target Duration | Bottleneck Factor |
|-------|-----------------|-------------------|
| Request Reception | < 10ms | Network latency |
| Parsing | < 50ms | String processing |
| Validation | < 20ms | Rule evaluation |
| Normalization | < 10ms | String transformations |
| Geocoding | < 400ms | External API call |
| Response Formation | < 10ms | JSON serialization |
| **Total** | **< 500ms** | Geocoding API (primary) |

#### 9.1.5.2 Time Budget Visualization

```mermaid
gantt
    title Single Address Request Time Budget (500ms Target)
    dateFormat X
    axisFormat %L ms
    
    section Request
    Reception and Validation    :a1, 0, 10
    
    section Pipeline
    Parsing                     :a2, 10, 60
    Validation                  :a3, 60, 80
    Normalization               :a4, 80, 90
    
    section External
    Geocoding API Call          :a5, 90, 490
    
    section Response
    Response Formation          :a6, 490, 500
```

#### 9.1.5.3 Batch Processing Performance Targets

| Batch Size | Target Duration | Per-Address Budget |
|------------|-----------------|-------------------|
| 1 address | < 500ms | 500ms |
| 10 addresses | < 6s | 600ms |
| 50 addresses | < 30s | 600ms |
| 100 addresses | < 60s | 600ms |
| 1000 addresses | < 10 min | 600ms |

---

### 9.1.6 Environment Variable Reference

#### 9.1.6.1 Required Configuration

| Variable | Purpose | Required | Default |
|----------|---------|----------|---------|
| `GEOCODING_PROVIDER` | Provider selector | Yes | None |

#### 9.1.6.2 Optional Credentials

| Variable | Provider | Type | Required |
|----------|----------|------|----------|
| `GOOGLE_MAPS_API_KEY` | Google Maps | Secret | Conditional |
| `SMARTYSTREETS_AUTH_ID` | SmartyStreets | Secret | Conditional |
| `SMARTYSTREETS_AUTH_TOKEN` | SmartyStreets | Secret | Conditional |

#### 9.1.6.3 Flask Configuration Variables

| Variable | Purpose | Default |
|----------|---------|---------|
| `FLASK_APP` | Application entry point | `app` |
| `FLASK_ENV` | Environment mode | `production` |
| `SECRET_KEY` | Cryptographic signing | Generated |
| `MAX_CONTENT_LENGTH` | Upload size limit | Configurable |

---

### 9.1.7 HTTP Response Code Reference

#### 9.1.7.1 Response Code Matrix

| HTTP Status | Condition | Description | Response Body |
|-------------|-----------|-------------|---------------|
| 200 OK | Request processed | Success or domain-level error | JSON result |
| 400 Bad Request | Invalid format | Request validation failed | Error details |
| 413 Payload Too Large | Size exceeded | Batch > 1000 or file too large | Limit info |
| 415 Unsupported Media Type | Wrong format | Invalid Content-Type or file type | Accepted types |
| 500 Internal Server Error | Unexpected failure | Server-side error | Generic message |

#### 9.1.7.2 Response Body Schema

**Success Response:**
```json
{
  "success": true,
  "data": {
    "original": "123 Main St, Columbus, OH, 43215",
    "parsed": {
      "street": "123 Main St",
      "city": "Columbus",
      "state": "OH",
      "zip": "43215"
    },
    "normalized": {
      "street_norm": "123 Main St",
      "city_norm": "Columbus",
      "state_norm": "OH",
      "zip5": "43215",
      "zip4": null
    },
    "geocode": {
      "latitude": 39.9612,
      "longitude": -82.9988,
      "provider": "us_census",
      "confidence": 0.95
    }
  }
}
```

**Error Response:**
```json
{
  "success": false,
  "error": {
    "row_index": null,
    "raw_value": "Invalid Address",
    "error_type": "parse_error",
    "message": "Unable to parse address components",
    "stage": "parsing"
  }
}
```

---

### 9.1.8 Container Resource Allocation

#### 9.1.8.1 Resource Configuration by Environment

| Resource | Development | Staging | Production |
|----------|-------------|---------|------------|
| CPU Request | 0.1 core | 0.25 core | 0.25 core |
| CPU Limit | 0.5 core | 0.5 core | 1.0 core |
| Memory Request | 128 MB | 256 MB | 256 MB |
| Memory Limit | 256 MB | 512 MB | 512 MB |
| Ephemeral Storage | 50 MB | 100 MB | 500 MB |

#### 9.1.8.2 Scaling Configuration

| Parameter | Minimum | Maximum | Rationale |
|-----------|---------|---------|-----------| 
| Container Instances | 2 | 20 | High availability; cost control |
| Gunicorn Workers | 3 | 9 | Based on CPU cores (2n+1) |
| Memory per Instance | 256 MB | 1 GB | Flask + Gunicorn footprint |

---

### 9.1.9 Gunicorn Server Configuration

#### 9.1.9.1 Production Configuration Parameters

| Parameter | Value | Purpose |
|-----------|-------|---------|
| `bind` | `0.0.0.0:8000` | Internal port binding |
| `workers` | `2 * cpu_count() + 1` | Process parallelism |
| `worker_class` | `sync` | Synchronous workers |
| `timeout` | 30 | Request timeout (seconds) |
| `keepalive` | 2 | Connection persistence (seconds) |
| `max_requests` | 1000 | Worker recycling threshold |
| `max_requests_jitter` | 50 | Staggered restart variance |
| `errorlog` | `-` (stdout) | Error log destination |
| `accesslog` | `-` (stdout) | Access log destination |
| `loglevel` | `info` | Log verbosity level |

---

### 9.1.10 Pre-commit Hook Configuration

#### 9.1.10.1 Code Quality Hooks

| Hook | Version | Purpose | Configuration |
|------|---------|---------|---------------|
| pre-commit-hooks | v4.5.0 | Trailing whitespace, EOF, YAML | Default |
| black | 24.3.0 | Code formatting | line-length=120 |
| isort | 5.13.2 | Import sorting | profile=black |
| language-formatters | v2.12.0 | YAML formatting | Default |

#### 9.1.10.2 Quality Gate Thresholds

| Gate | Tool | Success Criteria |
|------|------|------------------|
| Lint Check | Black, Flake8, isort | Zero violations |
| Type Check | MyPy | Zero type errors |
| Unit Tests | pytest | 100% pass, ≥90% coverage |
| Docker Build | Docker | Image builds successfully |

---

### 9.1.11 Logging Schema Reference

#### 9.1.11.1 Structured Log Entry Schema

| Field | Type | Description | Example |
|-------|------|-------------|---------|
| `timestamp` | string | ISO 8601 timestamp | `2024-01-15T10:30:00Z` |
| `level` | string | Log severity | `INFO`, `ERROR`, `WARNING` |
| `component` | string | Source component | `parser`, `validator`, `geocoder` |
| `request_id` | string | UUID correlation ID | `550e8400-e29b-41d4-a716-446655440000` |
| `message` | string | Human-readable message | Processing description |
| `context` | object | Stage-specific metadata | Error details |

#### 9.1.11.2 Log Level Usage

| Level | Usage | Examples |
|-------|-------|----------|
| DEBUG | Detailed debugging | Variable values, internal state |
| INFO | Normal operations | Request received, processing complete |
| WARNING | Recoverable issues | Provider retry, fallback invoked |
| ERROR | Processing failures | Validation failure, geocoding error |
| CRITICAL | System failures | Startup failure, configuration error |

---

### 9.1.12 API Endpoint Quick Reference

#### 9.1.12.1 Endpoint Summary

| Endpoint | Method | Content-Type | Purpose |
|----------|--------|--------------|---------|
| `/api/address` | POST | `application/json` | Single address processing |
| `/api/addresses` | POST | `application/json` | Batch processing (≤1000) |
| `/api/upload` | POST | `multipart/form-data` | CSV file upload |
| `/health` | GET | N/A | Liveness probe |
| `/ready` | GET | N/A | Readiness probe |

#### 9.1.12.2 Health Probe Configuration

| Parameter | Liveness Probe | Readiness Probe |
|-----------|----------------|-----------------|
| Endpoint | `/health` | `/ready` |
| Initial Delay | 10 seconds | 15 seconds |
| Period | 15 seconds | 10 seconds |
| Timeout | 5 seconds | 5 seconds |
| Failure Threshold | 3 consecutive | 3 consecutive |

---

## 9.2 GLOSSARY

This glossary provides definitions for technical terms, domain-specific concepts, and project-specific terminology used throughout this technical specification document.

### 9.2.1 Address Processing Terms

| Term | Definition |
|------|------------|
| **Address Normalization** | The process of standardizing address data format including case normalization, whitespace trimming, and ZIP code format standardization to ensure consistent output regardless of input variations. |
| **Address Parsing** | The extraction of structured components (street, city, state, ZIP) from a single-line address string using pattern recognition and parsing algorithms. |
| **Address Validation** | The verification of address completeness and format compliance, including state code validity and ZIP format checking against defined validation rules. |
| **Embedded Delimiter** | A delimiter character (comma) that appears within a quoted field value in a CSV file, requiring RFC-4180 compliant parsing to correctly identify field boundaries. |
| **Forward Geocoding** | The process of converting a human-readable address into geographic coordinates (latitude and longitude). Contrast with reverse geocoding. |
| **Geocoding Provider** | An external service API that converts addresses to geographic coordinates, such as Google Maps Geocoding API, Nominatim, US Census Geocoder, or SmartyStreets. |
| **Reverse Geocoding** | The process of converting geographic coordinates (latitude/longitude) into a human-readable address. Explicitly out of scope for this system per constraint C-004. |
| **ZIP+4** | The extended 9-digit U.S. ZIP code format (e.g., 44903-9722) providing more precise geographic targeting than the 5-digit format through the addition of a 4-digit delivery route code. |

### 9.2.2 Architecture and Design Terms

| Term | Definition |
|------|------------|
| **Application Factory Pattern** | A Flask design pattern where the application instance is created inside a factory function rather than at module level, enabling flexible configuration and testing scenarios. |
| **Defense-in-Depth** | A security strategy implementing multiple layers of security controls throughout the application stack, ensuring that no single point of failure can compromise the entire system. |
| **Greenfield Development** | Building a new software system from scratch without constraints from existing code, legacy systems, or infrastructure dependencies. |
| **Idempotent Operation** | An operation that produces the same result regardless of how many times it is performed, enabling safe retry behavior in distributed systems. |
| **Microservice** | A small, independently deployable service that performs a specific business function and communicates with other services via well-defined APIs, enabling independent scaling and deployment. |
| **Pipeline Processing Pattern** | A software design pattern where data flows through sequential processing stages, each transforming the data before passing it to the next stage. |
| **Pluggable Interface** | A design pattern allowing different implementations (such as geocoding providers) to be substituted without changing the client code that uses the interface. |
| **Stateless Architecture** | A design pattern where each request is processed independently without dependency on information from prior requests, enabling horizontal scaling and simplified state management. |

### 9.2.3 Infrastructure and Deployment Terms

| Term | Definition |
|------|------------|
| **Artifact Registry** | A Google Cloud service for storing, managing, and securing container images and other build artifacts used in the deployment pipeline. |
| **Container Orchestration** | The automated management of containerized application deployment, scaling, networking, and availability using platforms like Kubernetes or Cloud Run. |
| **Health Check** | An endpoint that reports the operational status of a service, used by orchestration platforms to manage container lifecycle and traffic routing. |
| **Liveness Probe** | A health check mechanism that determines if an application is running; consecutive failures trigger container restarts by the orchestration platform. |
| **Readiness Probe** | A health check mechanism that determines if an application is ready to accept requests; failures remove the instance from load balancer traffic. |
| **Rolling Deployment** | A deployment strategy that gradually replaces instances of the previous version with the new version, maintaining service availability throughout the update process. |
| **TLS Termination** | The decryption of encrypted HTTPS traffic at a proxy or load balancer layer before forwarding unencrypted traffic to backend services within a trusted network boundary. |

### 9.2.4 Data and Processing Terms

| Term | Definition |
|------|------------|
| **Batch Processing** | Processing multiple addresses in a single API request, supporting high-volume data operations while reducing API call overhead. |
| **In-Memory Processing** | Data processing that occurs entirely in RAM without persistent storage, typical of stateless microservices that do not retain data between requests. |
| **PII (Personally Identifiable Information)** | Data that can identify an individual, such as home addresses, which requires protection through encryption, access controls, and logging restrictions. |
| **RFC-4180** | The Internet Engineering Task Force standard specification for CSV (Comma-Separated Values) file format, defining rules for field quoting and embedded delimiter handling. |

### 9.2.5 Performance and Operations Terms

| Term | Definition |
|------|------------|
| **P95 Latency** | The 95th percentile response time, indicating that 95% of requests complete within this duration; used as a performance SLO metric. |
| **Recovery Point Objective (RPO)** | The maximum acceptable amount of data loss measured in time; for stateless services, this is typically zero as no persistent data exists. |
| **Recovery Time Objective (RTO)** | The target duration for restoring service after an outage or disruption, used to define disaster recovery requirements. |
| **Service Level Objective (SLO)** | A target value or range for a service level measured by a metric, such as 99.5% availability or < 500ms response time. |
| **WSGI (Web Server Gateway Interface)** | A Python specification defining how web servers communicate with web applications, implemented by servers like Gunicorn and uWSGI. |

---

## 9.3 ACRONYMS

This section provides expanded forms for all acronyms used throughout this technical specification document, organized alphabetically.

### 9.3.1 Technology and Standards Acronyms

| Acronym | Expansion | Context |
|---------|-----------|---------|
| **API** | Application Programming Interface | RESTful endpoints for address processing |
| **BSD** | Berkeley Software Distribution | Open-source license type for Flask and dependencies |
| **CLI** | Command Line Interface | Flask CLI commands via Click library |
| **CSV** | Comma-Separated Values | Input file format for batch address processing |
| **HTTP** | Hypertext Transfer Protocol | API communication protocol |
| **HTTPS** | Hypertext Transfer Protocol Secure | Encrypted API communication |
| **JSON** | JavaScript Object Notation | API request/response format |
| **MIME** | Multipurpose Internet Mail Extensions | File type validation |
| **REST** | Representational State Transfer | API architectural style |
| **RFC** | Request for Comments | Internet standards documents (e.g., RFC-4180) |
| **SQL** | Structured Query Language | Database query language |
| **TLS** | Transport Layer Security | Encryption protocol (version 1.2+) |
| **URI** | Uniform Resource Identifier | Resource location identifier |
| **URL** | Uniform Resource Locator | Web address specification |
| **UTF-8** | Unicode Transformation Format 8-bit | Character encoding standard |
| **UUID** | Universally Unique Identifier | Request correlation identifier |
| **WSGI** | Web Server Gateway Interface | Python web server specification |
| **XML** | Extensible Markup Language | Data format (not supported in this system) |
| **YAML** | YAML Ain't Markup Language | Configuration file format |

### 9.3.2 Cloud and Infrastructure Acronyms

| Acronym | Expansion | Context |
|---------|-----------|---------|
| **AR** | Artifact Registry | Google Cloud container image storage |
| **CPU** | Central Processing Unit | Container resource allocation |
| **DMZ** | Demilitarized Zone | Network security boundary |
| **ECS** | Elastic Container Service | AWS container orchestration (alternative) |
| **GCP** | Google Cloud Platform | Primary cloud provider |
| **GCS** | Google Cloud Storage | Object storage service |
| **HA** | High Availability | System reliability design |
| **IAM** | Identity and Access Management | GCP service account authentication |
| **LB** | Load Balancer | Traffic distribution component |
| **TTL** | Time To Live | Cache expiration mechanism |
| **VPC** | Virtual Private Cloud | GCP network isolation |

### 9.3.3 Development and CI/CD Acronyms

| Acronym | Expansion | Context |
|---------|-----------|---------|
| **CI/CD** | Continuous Integration / Continuous Deployment | Automated build and deployment pipeline |
| **E2E** | End-to-End | Testing methodology for complete user journeys |
| **EOF** | End of File | Pre-commit hook check |
| **FOSSA** | Free and Open Source Software Analysis | License compliance tooling |
| **GHA** | GitHub Actions | CI/CD workflow automation |
| **IDE** | Integrated Development Environment | Development tooling |
| **MIT** | Massachusetts Institute of Technology | Open-source license type |
| **npm** | Node Package Manager | Node.js dependency manager (reference only) |
| **PyPI** | Python Package Index | Python dependency registry |
| **SHA** | Secure Hash Algorithm | Git commit identifier, security hashing |

### 9.3.4 Monitoring and Performance Acronyms

| Acronym | Expansion | Context |
|---------|-----------|---------|
| **APM** | Application Performance Monitoring | Future observability enhancement |
| **ELK** | Elasticsearch, Logstash, Kibana | Log analytics platform option |
| **KPI** | Key Performance Indicator | Measurable success metrics |
| **OTLP** | OpenTelemetry Protocol | Future tracing export format |
| **P95** | 95th Percentile | Latency measurement metric |
| **RPO** | Recovery Point Objective | Data loss tolerance measure |
| **RTO** | Recovery Time Objective | Service restoration time target |
| **SEV** | Severity | Incident classification level |
| **SLA** | Service Level Agreement | Contractual performance guarantee |
| **SLO** | Service Level Objective | Performance target metric |

### 9.3.5 Security Acronyms

| Acronym | Expansion | Context |
|---------|-----------|---------|
| **HSTS** | HTTP Strict Transport Security | TLS enforcement mechanism |
| **JWT** | JSON Web Token | Future authentication consideration |
| **OAuth** | Open Authorization | Future authentication protocol option |
| **OWASP** | Open Web Application Security Project | Security standards reference |
| **PAM** | Pluggable Authentication Modules | Linux security module |
| **PII** | Personally Identifiable Information | Address data requiring protection |
| **RBAC** | Role-Based Access Control | Future authorization model |
| **XSS** | Cross-Site Scripting | Security vulnerability type |

### 9.3.6 Geographic and Domain Acronyms

| Acronym | Expansion | Context |
|---------|-----------|---------|
| **OSM** | OpenStreetMap | Nominatim geocoding data source |
| **U.S.** | United States | Geographic scope of address processing |
| **USPS** | United States Postal Service | Address standardization authority |
| **ZIP** | Zone Improvement Plan | U.S. postal code system |

### 9.3.7 Flask and Python Ecosystem Acronyms

| Acronym | Expansion | Context |
|---------|-----------|---------|
| **CHIPS** | Cookies Having Independent Partitioned State | Flask 3.1.x security feature |
| **PPA** | Personal Package Archive | Ubuntu Python package source |
| **LLM** | Large Language Model | AI integration capability (future) |

### 9.3.8 Time and Format Acronyms

| Acronym | Expansion | Context |
|---------|-----------|---------|
| **ISO 8601** | International Organization for Standardization 8601 | Date/time format standard |
| **UTC** | Coordinated Universal Time | Timestamp standard |

---

## 9.4 ASSUMPTIONS AND CONSTRAINTS QUICK REFERENCE

### 9.4.1 System Assumptions

| ID | Assumption | Impact |
|----|------------|--------|
| A-001 | Input addresses follow "street, city, state, ZIP" format | Parsing logic design |
| A-002 | All addresses are U.S.-based | Validation rule scope |
| A-003 | Geocoding provider API is available | External dependency |
| A-004 | Python 3.8+ runtime available | Library compatibility |
| A-005 | Network connectivity for geocoding | Feature availability |

### 9.4.2 System Constraints

| ID | Constraint | Source |
|----|------------|--------|
| C-001 | No authentication required | Tech Spec 1.3.2 |
| C-002 | No caching layer implementation | Tech Spec 1.3.2 |
| C-003 | JSON-only response format | Tech Spec 1.3.1 |
| C-004 | No reverse geocoding | Tech Spec 1.3.2 |
| C-005 | No international addresses | Tech Spec 1.3.2 |

---

## 9.5 FEATURE IDENTIFIER QUICK REFERENCE

| Feature ID | Feature Name | Category | Priority |
|------------|--------------|----------|----------|
| F-001 | CSV File Upload & Parsing | Input Processing | Critical |
| F-002 | Single Address API | API Endpoint | Critical |
| F-003 | Batch Address API | API Endpoint | Critical |
| F-004 | Address Parsing | Processing Layer | Critical |
| F-005 | Address Validation | Processing Layer | Critical |
| F-006 | Data Normalization | Processing Layer | Critical |
| F-007 | Geocoding Integration | External Integration | Critical |
| F-008 | Error Reporting | Cross-cutting | High |

---

## 9.6 VERSION COMPATIBILITY MATRIX

### 9.6.1 Core Stack Versions

| Component | Minimum Version | Recommended Version | Status |
|-----------|-----------------|---------------------|--------|
| Python | 3.9 | 3.11+ | Required |
| Flask | 3.1.0 | 3.1.x (latest) | Required |
| Werkzeug | 3.1.0 | 3.1.x (latest) | Auto-installed |
| Gunicorn | 23.0.0 | 23.x (latest) | Required |
| usaddress | 0.5.10 | 0.5.x (latest) | Required |
| geopy | 2.4.1 | 2.4.x (latest) | Required |

### 9.6.2 Development Tool Versions

| Tool | Minimum Version | Recommended Version |
|------|-----------------|---------------------|
| pytest | 8.0.0 | 8.x (latest) |
| pytest-flask | 1.3.0 | 1.3.x (latest) |
| pytest-cov | 4.1.0 | 4.x (latest) |
| black | 24.0.0 | 24.x (latest) |
| flake8 | 7.0.0 | 7.x (latest) |
| mypy | 1.8.0 | 1.x (latest) |

---

## 9.7 REFERENCES

### 9.7.1 Technical Specification Sections Referenced

| Section | Content Used |
|---------|--------------|
| `1.2 System Overview` | Project context, success criteria, KPIs |
| `2.1 Feature Catalog` | Feature definitions F-001 through F-008 |
| `2.6 Assumptions and Constraints` | Assumptions A-001 to A-005, Constraints C-001 to C-005 |
| `3.3 Open Source Dependencies` | Production and development dependency versions |
| `3.4 Third-Party Services` | Geocoding provider specifications |
| `3.7 Technology Stack Summary` | Version matrix, security posture |
| `4.6 ERROR HANDLING WORKFLOWS` | Error classification and recovery flow |
| `6.4 Security Architecture` | Security controls, PII protection |
| `6.5 Monitoring and Observability` | Health checks, logging, metrics, alerts |
| `7.2 PROGRAMMATIC INTERFACE SPECIFICATION` | API endpoint specifications |
| `8.5 CI/CD PIPELINE` | Build pipeline, quality gates |
| `8.8 DISASTER RECOVERY` | Recovery strategies, incident response |

### 9.7.2 Repository Files Referenced

| File | Purpose |
|------|---------|
| `geoaddress-50-csv.csv` | Sample address data (50 Ohio addresses, RFC-4180 format) |
| `app/requirements.txt` | Production Python dependencies |
| `app/.pre-commit-config.yaml` | Pre-commit hook configuration |

### 9.7.3 External Standards Referenced

| Standard | URL | Purpose |
|----------|-----|---------|
| RFC-4180 | https://tools.ietf.org/html/rfc4180 | CSV format specification |
| ISO 8601 | https://www.iso.org/iso-8601-date-and-time-format.html | Timestamp format |
| OWASP Top 10 | https://owasp.org/www-project-top-ten/ | Security standards |
| Flask Documentation | https://flask.palletsprojects.com/ | Framework reference |
| Gunicorn Documentation | https://docs.gunicorn.org/ | WSGI server reference |
| geopy Documentation | https://geopy.readthedocs.io/ | Geocoding library reference |

---

*End of Appendices Section*