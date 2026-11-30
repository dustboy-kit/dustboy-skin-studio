import os
import sys
from jinja2 import Environment, FileSystemLoader

# Configuration
template_dir = "templates"
output_dir = "config"
template_file = "app.yml"

# Create a Jinja2 environment
env = Environment(loader=FileSystemLoader(template_dir))
print(f"Using template file {template_file}")

template = env.get_template(template_file)

# Function to generate YAML configs
def generate_configs(ids, prefix):
    if not os.path.exists(output_dir):
        os.makedirs(output_dir)

    for device_id in ids:
        public = os.environ.get("NC28_PUBLIC") == "1"
        rendered_yaml = template.render(id=device_id, public=public)
        output_file = f"{output_dir}/{prefix}{device_id}{'-public' if public else ''}.yml"
        
        with open(output_file, "w") as f:
            f.write(rendered_yaml)
            print(f"Generated: {output_file}")

# Main function to run the script
def main():
    if len(sys.argv) < 4:
        print("Usage: python gen.py <prefix> <start> <end>")
        sys.exit(1)

    prefix = sys.argv[1]
    
    try:
        start = int(sys.argv[2])
        end = int(sys.argv[3])
    except ValueError:
        print("Error: Please provide integer values for start and end.")
        sys.exit(1)

    if start > end:
        print("Error: start should be less than or equal to end.")
        sys.exit(1)

    # Generate device IDs from start to end
    device_ids = [f"{i:03d}" for i in range(start, end + 1)]
    generate_configs(device_ids, prefix)

if __name__ == "__main__":
    main()
